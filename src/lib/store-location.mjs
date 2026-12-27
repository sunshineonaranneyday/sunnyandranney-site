/**
 * Single source of truth for Sunny & Ranney's physical showroom identity,
 * coordinates, Google Maps embed, share image, and nonprofit parent entity.
 *
 * Coordinates match the Google Business Profile pin (109A Oak St, Roswell, GA 30075).
 */
export const STORE_SCHEMA_ID = 'https://sunnyandranney.com/#store';
export const ORG_SCHEMA_ID = 'https://sunnyandranney.com/#organization';
export const STORE_NAME = 'Sunny & Ranney';
export const STORE_GEO = Object.freeze({
  latitude: 34.019254,
  longitude: -84.361011,
});
export const STORE_MAP_URL = 'https://maps.app.goo.gl/QXwgPyiX93HkwjwDA';
export const STORE_MAP_EMBED_URL =
  'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3306.9593635382657!2d-84.36101072419964!3d34.019254019471425!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x88f50d1cd2f8a7a7%3A0xfbc05f757f3bd1c2!2sSunny%20and%20Ranney!5e0!3m2!1sen!2sus!4v1779407841263!5m2!1sen!2sus';
export const STORE_OG_IMAGE =
  'https://imagedelivery.net/ROYFuPmfN2vPS6mt5sCkZQ/about/sunny-ranney-storefront/og';

export const NONPROFIT_PARENT_ORG = Object.freeze({
  '@type': 'NonprofitOrganization',
  '@id': 'https://sunshineonaranneyday.com/#organization',
  name: 'Sunshine on a Ranney Day',
  url: 'https://sunshineonaranneyday.com/',
});
