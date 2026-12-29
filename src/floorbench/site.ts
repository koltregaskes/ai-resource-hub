// FloorBench is its own small site that happens to live inside the AI Resource Hub.
// To give it its own address: change `origin` and `base`, and serve src/pages/floorbench and public/floorbench from there.
export const site = {
  name: 'FloorBench',
  origin: 'https://theairesourcehub.com',
  base: '/floorbench/',
  hub: 'https://theairesourcehub.com/',
};

export const at = (path = '') => `${site.base}${path}`;
export const file = (path: string) => at(`media/${path}`);
export const modelPage = (slug: string) => `${site.hub}models/${slug}/`;
export const pages = [
  { path: 'image/', label: 'Image' },
  { path: 'video/', label: 'Video' },
  { path: 'audio/', label: 'Audio' },
];
