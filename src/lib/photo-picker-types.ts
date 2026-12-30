export type PhotoSource = 'gallery' | 'uploads';
export type PhotoView = 'all' | 'recent' | 'favorites';
export type PhotoChoice = { src: string; label: string; category?: string };
export type PhotoQuery = {
  source: PhotoSource;
  q?: string;
  category?: string;
  view?: PhotoView;
  ids?: string[];
  exclude?: string[];
  offset?: number;
  limit?: number;
};
export type PhotoPage = {
  items: PhotoChoice[];
  categories: string[];
  total: number;
  nextOffset: number | null;
  revision: string;
};
