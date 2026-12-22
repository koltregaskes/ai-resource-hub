/**
 * The Hub's own sign-up and page-count service (see workers/waitlist).
 * One origin, so the page security policy only has to allow one extra address.
 */
export const SITE_SERVICES_ORIGIN = 'https://llatos-waitlist.kolstregaskes.workers.dev';
export const WAITLIST_ENDPOINT = `${SITE_SERVICES_ORIGIN}/waitlist`;
export const PAGE_COUNT_ENDPOINT = `${SITE_SERVICES_ORIGIN}/count`;
