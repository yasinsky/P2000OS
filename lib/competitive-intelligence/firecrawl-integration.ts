/**
 * Firecrawl validates the `integration` tag: only its own known names, or a custom value that
 * starts with "_". A plain "pmm-os" is rejected with HTTP 400 before any scraping happens.
 * Kept free of the SDK import so request-building code can use it.
 */
export const FIRECRAWL_INTEGRATION_TAG = "_pmm-os";
