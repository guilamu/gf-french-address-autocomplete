<?php
/**
 * Plugin Name: GF French Address Autocomplete
 * Plugin URI:  https://github.com/guilamu/gf-french-address-autocomplete
 * Description: Adds French address autocomplete to Gravity Forms Address fields
 *              using the free Base Adresse Nationale API (no API key required).
 * Version:     1.0.1
 * Author:      guilamu
 * Author URI:  https://github.com/guilamu
 * Text Domain: gf-french-address-autocomplete
 * Domain Path: /languages
 * Update URI:  https://github.com/guilamu/gf-french-address-autocomplete/
 * Requires at least: 6.0
 * Requires PHP: 7.4
 * License:     AGPL-3.0-or-later
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}

// Plugin constants.
define( 'GFFAA_VERSION',         '1.0.1' );
define( 'GFFAA_PATH',            plugin_dir_path( __FILE__ ) );
define( 'GFFAA_URL',             plugin_dir_url( __FILE__ ) );
define( 'GFFAA_MIN_GF_VERSION',  '2.7' );

// Include the GitHub auto-updater (no GF dependency).
require_once GFFAA_PATH . 'includes/class-github-updater.php';

// Load plugin text domain on init.
add_action( 'init', function () {
    load_plugin_textdomain(
        'gf-french-address-autocomplete',
        false,
        dirname( plugin_basename( __FILE__ ) ) . '/languages/'
    );
} );

// Bootstrap the GFAddOn on gform_loaded.
add_action( 'gform_loaded', array( 'GF_French_Address_Autocomplete_Bootstrap', 'load' ), 5 );

/**
 * Bootstrap class — loaded before GF, does not depend on GFAddOn.
 */
class GF_French_Address_Autocomplete_Bootstrap {

    /**
     * Load the main add-on class and register it with GFAddOn.
     */
    public static function load(): void {
        if ( ! method_exists( 'GFForms', 'include_addon_framework' ) ) {
            return;
        }

        require_once GFFAA_PATH . 'includes/class-gf-french-address-autocomplete.php';
        GFAddOn::register( 'GF_French_Address_Autocomplete' );
    }
}

/**
 * Helper function — returns the singleton instance of the add-on.
 *
 * @return GF_French_Address_Autocomplete
 */
function gf_french_address_autocomplete(): GF_French_Address_Autocomplete {
    return GF_French_Address_Autocomplete::get_instance();
}

/**
 * Add a "View details" thickbox link to the plugin row meta.
 *
 * @param array  $links Plugin row meta links.
 * @param string $file  Plugin file path.
 * @return array Modified links.
 */
add_filter( 'plugin_row_meta', function ( array $links, string $file ): array {
    if ( 'gf-french-address-autocomplete/gf-french-address-autocomplete.php' !== $file ) {
        return $links;
    }

    $links[] = sprintf(
        '<a href="%s" class="thickbox open-plugin-details-modal" aria-label="%s" data-title="%s">%s</a>',
        esc_url( self_admin_url(
            'plugin-install.php?tab=plugin-information&plugin=gf-french-address-autocomplete'
            . '&TB_iframe=true&width=772&height=926'
        ) ),
        esc_attr__( 'More information about GF French Address Autocomplete', 'gf-french-address-autocomplete' ),
        esc_attr__( 'GF French Address Autocomplete', 'gf-french-address-autocomplete' ),
        esc_html__( 'View details', 'gf-french-address-autocomplete' )
    );

    return $links;
}, 10, 2 );
