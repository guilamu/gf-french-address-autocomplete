<?php
/**
 * Main GF French Address Autocomplete Add-On Class.
 *
 * @package GF_French_Address_Autocomplete
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}

GFForms::include_addon_framework();

/**
 * Class GF_French_Address_Autocomplete
 *
 * Extends GFAddOn to integrate BAN address autocomplete into Gravity Forms.
 */
class GF_French_Address_Autocomplete extends GFAddOn {

    // -------------------------------------------------------------------------
    // Required class properties (GFAddOn framework)
    // -------------------------------------------------------------------------

    protected $_version                    = GFFAA_VERSION;
    protected $_min_gravityforms_version   = GFFAA_MIN_GF_VERSION;
    protected $_slug                       = 'gf-french-address-autocomplete';
    protected $_path                       = 'gf-french-address-autocomplete/gf-french-address-autocomplete.php';
    protected $_full_path                  = __FILE__;
    protected $_title                      = 'GF French Address Autocomplete';
    protected $_short_title                = 'French Autocomplete';

    // -------------------------------------------------------------------------
    // Capabilities — ALL five declared explicitly (Members plugin compatibility)
    // -------------------------------------------------------------------------

    protected $_capabilities               = array( 'gravityforms_edit_forms' );
    protected $_capabilities_settings_page = array( 'gravityforms_edit_forms' );
    protected $_capabilities_form_settings = array( 'gravityforms_edit_forms' );
    protected $_capabilities_plugin_page   = array( 'gravityforms_edit_forms' );
    protected $_capabilities_uninstall     = array( 'gravityforms_uninstall' );

    // -------------------------------------------------------------------------
    // Singleton
    // -------------------------------------------------------------------------

    private static $_instance = null;

    /**
     * Returns the singleton instance.
     *
     * @return GF_French_Address_Autocomplete
     */
    public static function get_instance(): self {
        if ( null === self::$_instance ) {
            self::$_instance = new self();
        }
        return self::$_instance;
    }

    // =========================================================================
    // Lifecycle methods
    // =========================================================================

    /**
     * Common init — runs in all contexts.
     */
    public function init() {
        parent::init();

        // Save coordinates as entry meta after submission.
        add_action( 'gform_after_submission', array( $this, 'save_coordinates' ), 10, 2 );
    }

    /**
     * Frontend init — enqueue assets conditionally.
     */
    public function init_frontend() {
        parent::init_frontend();

        add_filter( 'gform_enqueue_scripts', array( $this, 'maybe_enqueue_scripts' ), 10, 2 );
    }

    /**
     * Admin init — register field settings UI and editor scripts.
     */
    public function init_admin() {
        parent::init_admin();

        // Inject field-level settings into Address field editor (position 25).
        add_action( 'gform_field_standard_settings', array( $this, 'render_field_settings' ), 10, 2 );

        // Register tooltips.
        add_filter( 'gform_tooltips', array( $this, 'tooltips' ) );

        // Enqueue editor JS on form editor page.
        add_action( 'gform_editor_js', array( $this, 'enqueue_editor_script' ) );
    }

    // =========================================================================
    // Script & style enqueuing
    // =========================================================================

    /**
     * Enqueue assets only when the form has at least one Address field
     * with gffaaEnable = true.
     *
     * @param array $form     The current form object.
     * @param bool  $is_ajax  Whether the form is submitted via AJAX.
     * @return array The (unmodified) form object.
     */
    public function maybe_enqueue_scripts( $form, $is_ajax = false ) {
        $autocomplete_fields = $this->get_autocomplete_fields( $form );

        if ( empty( $autocomplete_fields ) ) {
            return $form;
        }

        $this->enqueue_scripts( $form );

        return $form;
    }

    /**
     * Register and enqueue frontend JS and CSS, then localize config.
     *
     * @param array $form The current form object.
     */
    public function enqueue_scripts( $form = '', $is_ajax = false ) {
        // Guard: this method is also called by GFAddOn in admin context with $form = ''.
        // Only proceed when we have a valid form array.
        if ( ! is_array( $form ) || empty( $form['id'] ) ) {
            return;
        }

        if ( ! wp_script_is( 'gffaa-autocomplete', 'registered' ) ) {
            wp_register_script(
                'gffaa-autocomplete',
                GFFAA_URL . 'assets/js/gffaa-autocomplete.js',
                array(),
                GFFAA_VERSION,
                true
            );
        }

        if ( ! wp_style_is( 'gffaa-autocomplete', 'registered' ) ) {
            wp_register_style(
                'gffaa-autocomplete',
                GFFAA_URL . 'assets/css/gffaa-autocomplete.css',
                array(),
                GFFAA_VERSION
            );
        }

        wp_enqueue_script( 'gffaa-autocomplete' );
        wp_enqueue_style( 'gffaa-autocomplete' );

        // Localize with full config (only once — wp_localize_script is idempotent).
        $api_url = apply_filters(
            'gffaa_api_url',
            'https://api-adresse.data.gouv.fr/search/',
            null,
            $form['id']
        );

        wp_localize_script( 'gffaa-autocomplete', 'gffaaConfig', array(
            'apiUrl'        => esc_url_raw( $api_url ),
            'resultLimit'   => (int) ( $this->get_plugin_setting( 'result_limit' )   ?: 5 ),
            'minChars'      => (int) ( $this->get_plugin_setting( 'min_chars' )      ?: 3 ),
            'debounceDelay' => (int) ( $this->get_plugin_setting( 'debounce_delay' ) ?: 300 ),
            'enableGeo'     => (bool) $this->get_plugin_setting( 'enable_geolocation' ),
            'forms'         => $this->get_autocomplete_forms_config(),
            'i18n'          => array(
                'noResults' => __( 'No results found',            'gf-french-address-autocomplete' ),
                'searching' => __( 'Searching\u2026',             'gf-french-address-autocomplete' ),
                'error'     => __( 'Error fetching suggestions',  'gf-french-address-autocomplete' ),
                'nResults'  => __( '%d suggestions',              'gf-french-address-autocomplete' ),
            ),
        ) );
    }

    // =========================================================================
    // Configuration helper
    // =========================================================================

    /**
     * Get all Address fields in a form that have gffaaEnable = true.
     *
     * @param array $form The form object.
     * @return array Array of GF_Field objects.
     */
    public function get_autocomplete_fields( $form ) {
        if ( empty( $form['fields'] ) ) {
            return array();
        }

        $fields = array();
        foreach ( $form['fields'] as $field ) {
            if ( 'address' === $field->type && ! empty( $field->gffaaEnable ) ) {
                $fields[] = $field;
            }
        }

        return $fields;
    }

    /**
     * Build the JS-side configuration for all forms that have autocomplete-enabled fields.
     * Returns an array keyed by form_id, with per-field settings.
     *
     * @return array
     */
    public function get_autocomplete_forms_config(): array {
        $forms  = GFAPI::get_forms();
        $config = array();

        if ( ! is_array( $forms ) ) {
            return $config;
        }

        foreach ( $forms as $form ) {
            $autocomplete_fields = $this->get_autocomplete_fields( $form );

            if ( empty( $autocomplete_fields ) ) {
                continue;
            }

            $fields_config = array();
            foreach ( $autocomplete_fields as $field ) {
                // Allow developers to override params per form/field.
                $params = apply_filters( 'gffaa_api_params', array(
                    'limit' => (int) ( $this->get_plugin_setting( 'result_limit' ) ?: 5 ),
                ), $field, $form['id'] );

                $fields_config[ (int) $field->id ] = array(
                    'params' => $params,
                );
            }

            $config[ (string) $form['id'] ] = array(
                'addressFieldIds' => array_map( 'intval', array_keys( $fields_config ) ),
                'fields'          => $fields_config,
            );
        }

        return $config;
    }

    // =========================================================================
    // Plugin settings
    // =========================================================================

    /**
     * Plugin-level settings fields.
     *
     * @return array
     */
    public function plugin_settings_fields(): array {
        return array(
            array(
                'title'       => esc_html__( 'General Settings', 'gf-french-address-autocomplete' ),
                'description' => esc_html__( 'Configure the behaviour of the French address autocomplete.', 'gf-french-address-autocomplete' ),
                'fields'      => array(

                    array(
                        'type'          => 'text',
                        'name'          => 'result_limit',
                        'label'         => esc_html__( 'Number of suggestions', 'gf-french-address-autocomplete' ),
                        'tooltip'       => esc_html__( 'Maximum number of address suggestions shown in the dropdown (1–20).', 'gf-french-address-autocomplete' ),
                        'default_value' => '5',
                        'input_type'    => 'number',
                        'class'         => 'small',
                    ),

                    array(
                        'type'          => 'text',
                        'name'          => 'min_chars',
                        'label'         => esc_html__( 'Minimum characters to trigger', 'gf-french-address-autocomplete' ),
                        'tooltip'       => esc_html__( 'Autocomplete is triggered after this many characters are typed (1–10).', 'gf-french-address-autocomplete' ),
                        'default_value' => '3',
                        'input_type'    => 'number',
                        'class'         => 'small',
                    ),

                    array(
                        'type'          => 'text',
                        'name'          => 'debounce_delay',
                        'label'         => esc_html__( 'Debounce delay (ms)', 'gf-french-address-autocomplete' ),
                        'tooltip'       => esc_html__( 'Delay in milliseconds between keystrokes and the API request (100–2000).', 'gf-french-address-autocomplete' ),
                        'default_value' => '300',
                        'input_type'    => 'number',
                        'class'         => 'small',
                    ),

                    array(
                        'type'    => 'checkbox',
                        'name'    => 'enable_geolocation',
                        'label'   => esc_html__( 'Geolocation bias', 'gf-french-address-autocomplete' ),
                        'tooltip' => esc_html__( 'When enabled, the browser will request the user\'s location once to bias autocomplete results toward their area.', 'gf-french-address-autocomplete' ),
                        'choices' => array(
                            array(
                                'name'          => 'enable_geolocation',
                                'label'         => esc_html__( 'Bias results by user location (Browser Geolocation API)', 'gf-french-address-autocomplete' ),
                                'default_value' => 0,
                            ),
                        ),
                    ),

                    array(
                        'type'  => 'save',
                        'value' => esc_html__( 'Save Settings', 'gf-french-address-autocomplete' ),
                    ),
                ),
            ),
        );
    }

    // =========================================================================
    // Per-field settings (Address field editor)
    // =========================================================================

    /**
     * Render the autocomplete settings inside the Address field editor.
     *
     * Hooked to gform_field_standard_settings at position 25.
     *
     * @param int $position The settings group position.
     * @param int $form_id  The current form ID.
     */
    public function render_field_settings( $position, $form_id ) {
        if ( 25 !== (int) $position ) {
            return;
        }
        ?>
        <li class="gffaa-field-setting field_setting" style="display:none;">
            <input type="checkbox"
                   id="gffaa-enable"
                   onclick="SetFieldProperty( 'gffaaEnable', this.checked );"
                   onkeypress="SetFieldProperty( 'gffaaEnable', this.checked );"
            />
            <label for="gffaa-enable" class="inline">
                <?php esc_html_e( 'Enable French address autocomplete', 'gf-french-address-autocomplete' ); ?>
                <?php gform_tooltip( 'gffaa_enable' ); ?>
            </label>
        </li>
        <?php
    }

    /**
     * Register tooltips for the field settings.
     *
     * @param array $tooltips Existing tooltips.
     * @return array
     */
    public function tooltips( $tooltips ) {
        $tooltips['gffaa_enable'] = sprintf(
            '<h6>%s</h6> %s',
            esc_html__( 'French Address Autocomplete', 'gf-french-address-autocomplete' ),
            esc_html__( 'Enable autocomplete from the Base Adresse Nationale (BAN) on this Address field.', 'gf-french-address-autocomplete' )
        );

        return $tooltips;
    }

    /**
     * Enqueue the form editor JS that binds field settings for Address fields.
     */
    public function enqueue_editor_script() {
        wp_enqueue_script(
            'gffaa-editor',
            GFFAA_URL . 'assets/js/gffaa-editor.js',
            array( 'jquery' ),
            GFFAA_VERSION,
            true
        );
    }

    // =========================================================================
    // Post-submission: save coordinates as entry meta
    // =========================================================================

    /**
     * After entry is saved, store lat/lng/place as entry meta for each Address
     * field that had autocomplete enabled and where the user selected a suggestion.
     *
     * @param array $entry The submitted entry.
     * @param array $form  The current form.
     */
    public function save_coordinates( array $entry, array $form ): void {
        $autocomplete_fields = $this->get_autocomplete_fields( $form );

        if ( empty( $autocomplete_fields ) ) {
            return;
        }

        foreach ( $autocomplete_fields as $field ) {

            $field_id = (int) $field->id;

            // Latitude.
            $lat_key = 'gffaa_lat_' . $field_id;
            $lat_raw = rgpost( $lat_key );
            if ( '' !== $lat_raw && null !== $lat_raw ) {
                gform_update_meta( $entry['id'], $lat_key, (float) $lat_raw );
            }

            // Longitude.
            $lng_key = 'gffaa_lng_' . $field_id;
            $lng_raw = rgpost( $lng_key );
            if ( '' !== $lng_raw && null !== $lng_raw ) {
                gform_update_meta( $entry['id'], $lng_key, (float) $lng_raw );
            }

            // Full BAN feature JSON.
            $place_key = 'gffaa_place_' . $field_id;
            $place_raw = rgpost( $place_key );
            if ( ! empty( $place_raw ) ) {
                // Validate that it is JSON before storing.
                $decoded = json_decode( wp_unslash( $place_raw ), true );
                if ( json_last_error() === JSON_ERROR_NONE ) {
                    gform_update_meta( $entry['id'], $place_key, wp_json_encode( $decoded ) );
                }
            }
        }
    }

    // =========================================================================
    // Uninstall
    // =========================================================================

    /**
     * Full cleanup on uninstall.
     *
     * Deletes all plugin options, all gffaa_* entry meta, and the GitHub
     * updater transient.
     *
     * @return bool
     */
    public function uninstall(): bool {
        global $wpdb;

        // Delete plugin settings stored as a single option by GFAddOn.
        $this->delete_plugin_settings();

        // Delete all gffaa_* options (e.g. if any were stored individually).
        $options = $wpdb->get_col(
            "SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE 'gffaa_%'"
        );
        foreach ( $options as $option ) {
            delete_option( $option );
        }

        // Delete all gffaa_* entry meta in bulk.
        $wpdb->query(
            "DELETE FROM {$wpdb->prefix}gf_entry_meta WHERE meta_key LIKE 'gffaa_%'"
        );

        // Delete GitHub updater transient.
        delete_transient( 'gffaa_github_release' );

        return true;
    }
}
