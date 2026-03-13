/**
 * GF French Address Autocomplete — Frontend JavaScript
 *
 * Provides address autocomplete for Gravity Forms Address fields
 * using the Base Adresse Nationale (BAN) API.
 *
 * @package GF_French_Address_Autocomplete
 * @version 1.0.0
 */

/* global gffaaConfig, gform */

( function () {
    'use strict';

    // =========================================================================
    // Utility helpers
    // =========================================================================

    /**
     * Debounce — delay execution of fn until after `delay` ms of silence.
     *
     * @param {Function} fn
     * @param {number}   delay
     * @returns {Function}
     */
    function debounce( fn, delay ) {
        let timer;
        return function ( ...args ) {
            clearTimeout( timer );
            timer = setTimeout( () => fn.apply( this, args ), delay );
        };
    }

    /**
     * Escape a string for safe insertion inside HTML text / attribute.
     *
     * @param {string} str
     * @returns {string}
     */
    function escapeHtml( str ) {
        return String( str )
            .replace( /&/g, '&amp;' )
            .replace( /</g, '&lt;' )
            .replace( />/g, '&gt;' )
            .replace( /"/g, '&quot;' )
            .replace( /'/g, '&#39;' );
    }

    /**
     * Wrap all occurrences of `query` inside `text` with <mark>.
     *
     * @param {string} text
     * @param {string} query
     * @returns {string} HTML string with matches highlighted.
     */
    function highlightMatch( text, query ) {
        if ( ! query ) {
            return escapeHtml( text );
        }
        const escaped = query.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' );
        // Escape for HTML first, then highlight on the escaped version.
        const safeText  = escapeHtml( text );
        const safeQuery = escapeHtml( query );
        if ( ! safeQuery ) {
            return safeText;
        }
        const re = new RegExp(
            safeQuery.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' ),
            'gi'
        );
        return safeText.replace( re, '<mark>$&</mark>' );
    }

    // =========================================================================
    // GFFAAAutocomplete class
    // =========================================================================

    class GFFAAAutocomplete {

        /**
         * @param {HTMLInputElement} input       The Address Line 1 input.
         * @param {string|number}   formId       GF form ID.
         * @param {string|number}   fieldId      GF field ID.
         * @param {Object}          fieldConfig  Per-field configuration (restrictType, params).
         */
        constructor( input, formId, fieldId, fieldConfig ) {
            this.input       = input;
            this.formId      = String( formId );
            this.fieldId     = String( fieldId );
            this.fieldConfig = fieldConfig;
            this.listEl      = null;
            this.liveEl      = null;
            this.hiddenLat   = null;
            this.hiddenLng   = null;
            this.hiddenPlace = null;
            this.controller  = null; // AbortController for in-flight requests
            this.currentQuery = '';
            this.userLat     = null;
            this.userLng     = null;
            this.activeIndex = -1;
            this._justSelected = false; // Flag to suppress re-fetch after selection
            this.listId      = `gffaa-list-${this.formId}-${this.fieldId}`;

            this._setup();
        }

        // -------------------------------------------------------------------------
        // Setup
        // -------------------------------------------------------------------------

        /**
         * Create DOM elements, attach ARIA attributes and event listeners.
         */
        _setup() {
            const input   = this.input;
            const formId  = this.formId;
            const fieldId = this.fieldId;

            // Disable native browser autocomplete.
            input.setAttribute( 'autocomplete', 'nope' );

            // ARIA attributes on the input.
            input.setAttribute( 'aria-autocomplete', 'list' );
            input.setAttribute( 'aria-controls', this.listId );
            input.setAttribute( 'aria-expanded', 'false' );
            input.setAttribute( 'role', 'combobox' );

            // Suggestion listbox.
            const list = document.createElement( 'ul' );
            list.id             = this.listId;
            list.setAttribute( 'role', 'listbox' );
            list.setAttribute( 'aria-label', gffaaConfig.i18n.noResults );
            list.classList.add( 'gffaa-suggestions' );
            list.hidden = true;

            // Insert after the Street Address input's direct parent (e.g. <span class="address_line_1">).
            // Do NOT use .ginput_container — that wraps ALL sub-fields and positions the list too low.
            const container = input.parentNode;
            container.style.position = 'relative';
            container.appendChild( list );
            this.listEl = list;

            // Hidden live region for screen readers.
            const live = document.createElement( 'div' );
            live.setAttribute( 'aria-live', 'polite' );
            live.setAttribute( 'aria-atomic', 'true' );
            live.classList.add( 'gffaa-sr-only' );
            container.appendChild( live );
            this.liveEl = live;

            // Hidden inputs for lat / lng / full feature JSON.
            const fieldContainer = input.closest( 'li.gfield' ) || container;

            this.hiddenLat   = this._createHidden( `gffaa_lat_${fieldId}`,   fieldContainer );
            this.hiddenLng   = this._createHidden( `gffaa_lng_${fieldId}`,   fieldContainer );
            this.hiddenPlace = this._createHidden( `gffaa_place_${fieldId}`, fieldContainer );

            // Geolocation (once per field instance).
            if ( gffaaConfig.enableGeo && navigator.geolocation ) {
                navigator.geolocation.getCurrentPosition(
                    ( pos ) => {
                        this.userLat = pos.coords.latitude;
                        this.userLng = pos.coords.longitude;
                    },
                    () => { /* silently ignore */ },
                    { timeout: 5000, maximumAge: 60000 }
                );
            }

            // Event listeners.
            let debounceTimer = null;
            const debouncedFetch = ( query ) => {
                clearTimeout( debounceTimer );
                debounceTimer = setTimeout(
                    () => this.fetchSuggestions( query ),
                    gffaaConfig.debounceDelay
                );
            };

            // Store cancel function so selectSuggestion can kill pending timers.
            this._cancelDebounce = () => clearTimeout( debounceTimer );

            input.addEventListener( 'input', () => {
                // Skip if the input change was from selecting a suggestion.
                if ( this._justSelected ) {
                    this._justSelected = false;
                    return;
                }
                const q = input.value.trim();
                this.currentQuery = q;
                if ( q.length < gffaaConfig.minChars ) {
                    this._closeList();
                    return;
                }
                debouncedFetch( q );
            } );

            input.addEventListener( 'keydown', ( e ) => this._handleKeydown( e ) );

            input.addEventListener( 'blur', () => {
                // Delayed close so clicks on list items can fire first.
                setTimeout( () => this._closeList(), 200 );
            } );
        }

        /**
         * Create a hidden input and append it to a container.
         *
         * @param {string}      name
         * @param {HTMLElement} container
         * @returns {HTMLInputElement}
         */
        _createHidden( name, container ) {
            const el = document.createElement( 'input' );
            el.type  = 'hidden';
            el.name  = name;
            el.value = '';
            container.appendChild( el );
            return el;
        }

        // -------------------------------------------------------------------------
        // API fetch
        // -------------------------------------------------------------------------

        /**
         * Fetch suggestions from the BAN API.
         *
         * @param {string} query
         */
        async fetchSuggestions( query ) {
            if ( query.length < gffaaConfig.minChars ) {
                return;
            }

            // Abort previous in-flight request.
            if ( this.controller ) {
                this.controller.abort();
            }
            this.controller = new AbortController();

            // Build URL.
            const url = new URL( gffaaConfig.apiUrl );
            url.searchParams.set( 'q',     query );
            url.searchParams.set( 'limit', String( gffaaConfig.resultLimit ) );
            if ( this.userLat !== null && this.userLng !== null ) {
                url.searchParams.set( 'lat', String( this.userLat ) );
                url.searchParams.set( 'lon', String( this.userLng ) );
            }

            // Loading indicator.
            this.input.classList.add( 'gffaa-loading' );

            try {
                const response = await fetch( url.toString(), {
                    signal: this.controller.signal,
                } );

                if ( ! response.ok ) {
                    throw new Error( `HTTP ${response.status}` );
                }

                const data     = await response.json();
                const features = data.features || [];

                // Dispatch before-render event.
                document.dispatchEvent( new CustomEvent( 'gffaa_before_render', {
                    detail: {
                        features,
                        query,
                        formId:  this.formId,
                        fieldId: this.fieldId,
                    },
                } ) );

                this.renderSuggestions( features, query );

            } catch ( err ) {
                if ( err.name === 'AbortError' ) {
                    return; // Cancelled — do nothing.
                }
                this._showMessage( gffaaConfig.i18n.error, 'gffaa-error' );
            } finally {
                this.input.classList.remove( 'gffaa-loading' );
            }
        }

        // -------------------------------------------------------------------------
        // Rendering
        // -------------------------------------------------------------------------

        /**
         * Render suggestion items in the dropdown list.
         *
         * @param {Array}  features BAN API feature array.
         * @param {string} query    Current search query.
         */
        renderSuggestions( features, query ) {
            const list = this.listEl;
            list.innerHTML = '';
            this.activeIndex = -1;

            if ( features.length === 0 ) {
                this._showMessage( gffaaConfig.i18n.noResults, 'gffaa-no-results' );
                this._announce( gffaaConfig.i18n.noResults );
                return;
            }

            features.forEach( ( feature, index ) => {
                const props = feature.properties;

                // Allow customisation of displayed label via JS event.
                let labelText = props.label;
                const labelEvent = new CustomEvent( 'gffaa_suggestion_label', {
                    detail:     { feature, label: labelText },
                    cancelable: false,
                    bubbles:    false,
                } );
                document.dispatchEvent( labelEvent );
                if ( labelEvent.detail.label !== labelText ) {
                    labelText = labelEvent.detail.label;
                }

                const li = document.createElement( 'li' );
                li.id               = `${this.listId}-item-${index}`;
                li.setAttribute( 'role', 'option' );
                li.setAttribute( 'aria-selected', 'false' );
                li.tabIndex = -1;
                li.dataset.feature  = JSON.stringify( feature );

                const mainSpan = document.createElement( 'span' );
                mainSpan.classList.add( 'gffaa-label' );
                mainSpan.innerHTML = highlightMatch( labelText, query );

                const subSpan = document.createElement( 'span' );
                subSpan.classList.add( 'gffaa-sublabel' );
                subSpan.textContent = props.context || '';

                li.appendChild( mainSpan );
                li.appendChild( subSpan );

                li.addEventListener( 'click', () => {
                    this.selectSuggestion( feature );
                } );

                li.addEventListener( 'keydown', ( e ) => {
                    if ( e.key === 'Enter' ) {
                        e.preventDefault();
                        this.selectSuggestion( feature );
                    }
                } );

                list.appendChild( li );
            } );

            list.hidden = false;
            this.input.setAttribute( 'aria-expanded', 'true' );

            const countMsg = gffaaConfig.i18n.nResults.replace( '%d', features.length );
            this._announce( countMsg );
        }

        /**
         * Show a single informational message inside the dropdown.
         *
         * @param {string} text
         * @param {string} cssClass
         */
        _showMessage( text, cssClass ) {
            const list = this.listEl;
            list.innerHTML = '';
            const li = document.createElement( 'li' );
            li.classList.add( cssClass );
            li.textContent = text;
            list.appendChild( li );
            list.hidden = false;
            this.input.setAttribute( 'aria-expanded', 'true' );
        }

        /**
         * Announce text to screen readers via the live region.
         *
         * @param {string} text
         */
        _announce( text ) {
            this.liveEl.textContent = '';
            // Force a DOM reflow so some screen readers re-read the region.
            requestAnimationFrame( () => {
                this.liveEl.textContent = text;
            } );
        }

        // -------------------------------------------------------------------------
        // Selection
        // -------------------------------------------------------------------------

        /**
         * Populate all GF Address sub-fields from the selected BAN feature.
         *
         * @param {Object} feature A BAN API GeoJSON feature.
         */
        selectSuggestion( feature ) {
            // Suppress re-fetch when we programmatically update the input value.
            this._justSelected = true;
            // Cancel any pending debounced fetch from earlier keystrokes.
            if ( this._cancelDebounce ) {
                this._cancelDebounce();
            }

            const props    = feature.properties;
            const geom     = feature.geometry;
            const formId   = this.formId;
            const fieldId  = this.fieldId;

            // Build field mapping.
            const contextParts = ( props.context || '' ).split( ', ' );
            // context = "80, Somme, Hauts-de-France"  (dept_number, dept_name, region)
            const regionName   = contextParts[ 2 ] || '';

            // Line 1 : housenumber + street (or name as fallback).
            const line1 = [
                props.housenumber || '',
                props.street || props.name || '',
            ].filter( Boolean ).join( ' ' ).trim();

            let mapping = {
                1: line1,          // Address Line 1
                3: props.city     || '',    // City
                4: regionName,              // State / Region
                5: props.postcode || '',    // ZIP / Postal code
                6: 'France',               // Country
            };

            // Allow developers to override field mapping.
            mapping = this._applyFilter( 'gffaa_field_mapping', mapping, feature );

            // Populate each sub-field and fire input + change events.
            Object.entries( mapping ).forEach( ( [ subIndex, value ] ) => {
                const selector = `#input_${formId}_${fieldId}_${subIndex}`;
                const el = document.querySelector( selector );
                if ( ! el ) {
                    return;
                }

                if ( el.tagName === 'SELECT' ) {
                    // Find the option whose text or value contains the value.
                    for ( let i = 0; i < el.options.length; i++ ) {
                        if (
                            el.options[ i ].value.toLowerCase() === value.toLowerCase() ||
                            el.options[ i ].text.toLowerCase()  === value.toLowerCase()
                        ) {
                            el.selectedIndex = i;
                            break;
                        }
                    }
                } else {
                    el.value = value;
                }

                el.dispatchEvent( new Event( 'input',  { bubbles: true } ) );
                el.dispatchEvent( new Event( 'change', { bubbles: true } ) );

                // Let GF re-evaluate conditional logic.
                if ( typeof window.gf_input_change === 'function' ) {
                    window.gf_input_change( el, formId, fieldId );
                }
            } );

            // Persist coordinates in hidden inputs.
            if ( geom && Array.isArray( geom.coordinates ) ) {
                this.hiddenLng.value = geom.coordinates[ 0 ] || ''; // longitude
                this.hiddenLat.value = geom.coordinates[ 1 ] || ''; // latitude
            }

            // Persist full feature JSON.
            this.hiddenPlace.value = JSON.stringify( feature );

            // Dispatch gffaa_place_selected for third-party developers.
            document.dispatchEvent( new CustomEvent( 'gffaa_place_selected', {
                detail: {
                    feature,
                    formId:  this.formId,
                    fieldId: this.fieldId,
                },
            } ) );

            // Close dropdown and return focus.
            this._closeList();
            this.input.focus();
        }

        /**
         * Lightweight client-side filter dispatcher.
         * Allows JS plugins to override mapping via the gffaa_field_mapping event.
         *
         * @param {string} filterName
         * @param {*}      value
         * @param {...*}   extra
         * @returns {*}
         */
        _applyFilter( filterName, value, ...extra ) {
            const ev = new CustomEvent( filterName, {
                detail: { value, extra, formId: this.formId, fieldId: this.fieldId },
                cancelable: false,
            } );
            document.dispatchEvent( ev );
            return ev.detail.value;
        }

        // -------------------------------------------------------------------------
        // Keyboard navigation
        // -------------------------------------------------------------------------

        /**
         * Handle keydown events on the input for ARIA-compliant keyboard navigation.
         *
         * @param {KeyboardEvent} e
         */
        _handleKeydown( e ) {
            const items = Array.from(
                this.listEl.querySelectorAll( 'li[role="option"]' )
            );

            if ( this.listEl.hidden || items.length === 0 ) {
                return;
            }

            switch ( e.key ) {
                case 'ArrowDown':
                    e.preventDefault();
                    this.activeIndex = ( this.activeIndex + 1 ) % items.length;
                    this._focusItem( items );
                    break;

                case 'ArrowUp':
                    e.preventDefault();
                    this.activeIndex = ( this.activeIndex - 1 + items.length ) % items.length;
                    this._focusItem( items );
                    break;

                case 'Enter':
                    if ( this.activeIndex >= 0 && items[ this.activeIndex ] ) {
                        e.preventDefault();
                        items[ this.activeIndex ].click();
                    }
                    break;

                case 'Escape':
                    this._closeList();
                    this.input.focus();
                    break;

                case 'Tab':
                    this._closeList();
                    break;
            }
        }

        /**
         * Move visual + ARIA focus to the item at activeIndex.
         *
         * @param {HTMLElement[]} items
         */
        _focusItem( items ) {
            items.forEach( ( li, i ) => {
                const active = i === this.activeIndex;
                li.setAttribute( 'aria-selected', active ? 'true' : 'false' );
                if ( active ) {
                    li.focus();
                    this.input.setAttribute( 'aria-activedescendant', li.id );
                }
            } );
        }

        // -------------------------------------------------------------------------
        // Close helper
        // -------------------------------------------------------------------------

        /**
         * Close the suggestion dropdown and reset ARIA state.
         */
        _closeList() {
            this.listEl.innerHTML = '';
            this.listEl.hidden = true;
            this.input.setAttribute( 'aria-expanded', 'false' );
            this.input.removeAttribute( 'aria-activedescendant' );
            this.activeIndex = -1;
        }
    }

    // =========================================================================
    // Global click-outside handler (shared, one listener for all instances)
    // =========================================================================

    const instances = [];

    document.addEventListener( 'click', ( e ) => {
        instances.forEach( ( inst ) => {
            if ( ! inst.listEl.contains( e.target ) && e.target !== inst.input ) {
                inst._closeList();
            }
        } );
    } );

    // =========================================================================
    // Initialisation
    // =========================================================================

    /**
     * Initialise autocomplete for all Address fields in the given form.
     *
     * @param {string|number} formId
     */
    function initForm( formId ) {
        if ( ! window.gffaaConfig || ! gffaaConfig.forms ) {
            return;
        }

        const formConfig = gffaaConfig.forms[ String( formId ) ];
        if ( ! formConfig ) {
            return;
        }

        ( formConfig.addressFieldIds || [] ).forEach( ( fieldId ) => {
            const selector = `#input_${formId}_${fieldId}_1`;
            const input    = document.querySelector( selector );

            if ( ! input ) {
                return;
            }

            // Avoid double-initialisation.
            if ( input.dataset.gffaaInit === '1' ) {
                return;
            }
            input.dataset.gffaaInit = '1';

            // Get per-field config or empty object.
            const fieldConfig = ( formConfig.fields && formConfig.fields[ fieldId ] ) || {};
            const inst = new GFFAAAutocomplete( input, formId, fieldId, fieldConfig );
            instances.push( inst );
        } );
    }

    // DOMContentLoaded — handles non-AJAX page loads.
    document.addEventListener( 'DOMContentLoaded', () => {
        if ( ! window.gffaaConfig || ! gffaaConfig.forms ) {
            return;
        }
        Object.keys( gffaaConfig.forms ).forEach( ( formId ) => initForm( formId ) );

        // GF post_render — handles AJAX and multi-page forms.
        // Registered here because gform may not exist when the script first loads.
        if ( typeof window.gform !== 'undefined' && typeof gform.addAction === 'function' ) {
            gform.addAction( 'gform_post_render', function ( formId ) {
                initForm( formId );
            } );
        }
    } );

} )();
