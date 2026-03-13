<?php
/**
 * Uninstall GF French Address Autocomplete.
 *
 * Executed automatically by WordPress when the plugin is deleted.
 * Removes all traces of the plugin: options, entry meta, transients.
 *
 * @package GF_French_Address_Autocomplete
 */

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
    exit;
}

global $wpdb;

// Remove all options whose name starts with gffaa_.
$options = $wpdb->get_col(
    "SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE 'gffaa_%'"
);
foreach ( $options as $option ) {
    delete_option( $option );
}

// Remove the GFAddOn settings option (stored as gravityformsaddon_gf-french-address-autocomplete_settings).
delete_option( 'gravityformsaddon_gf-french-address-autocomplete_settings' );
delete_option( 'gravityformsaddon_gf-french-address-autocomplete_version' );

// Delete all gffaa_* entry meta in bulk.
if ( $wpdb->get_var( "SHOW TABLES LIKE '{$wpdb->prefix}gf_entry_meta'" ) ) {
    $wpdb->query(
        "DELETE FROM {$wpdb->prefix}gf_entry_meta WHERE meta_key LIKE 'gffaa_%'"
    );
}

// Delete GitHub updater transient.
delete_transient( 'gffaa_github_release' );
