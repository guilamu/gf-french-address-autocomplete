/**
 * GF French Address Autocomplete — Form Editor Field Settings
 *
 * Adds per-field settings (enable) to Address fields in the GF form editor.
 *
 * @package GF_French_Address_Autocomplete
 */

/* global fieldSettings, jQuery, SetFieldProperty */

( function ( $ ) {
    'use strict';

    // Register our settings elements with the Address field type.
    if ( typeof fieldSettings !== 'undefined' ) {
        fieldSettings.address += ', .gffaa-field-setting';
    }

    // When a field is selected in the editor, populate our settings from the field object.
    $( document ).on( 'gform_load_field_settings', function ( event, field ) {
        $( '#gffaa-enable' ).prop( 'checked', field.gffaaEnable === true );
    } );

} )( jQuery );
