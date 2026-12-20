/**
 * The biggest vendor price list Admin > Vendors takes (Best's Pricebook is a few MB), checked in
 * the browser as soon as a file is picked and again by /api/admin/vendor-price-list/. Medusa's
 * price-list route takes a 30mb body, which this fits as base64 with room to spare.
 */
export const MOST_PRICE_LIST_BYTES = 20 * 1024 * 1024;

/** The longest base64 a file of MOST_PRICE_LIST_BYTES can be. */
export const MOST_PRICE_LIST_BASE64 = Math.ceil(MOST_PRICE_LIST_BYTES / 3) * 4;

export const TOO_BIG_MESSAGE = 'That file is over 20 MB. Send the vendor’s Excel or CSV version instead.';
