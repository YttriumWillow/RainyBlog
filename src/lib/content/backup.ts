import { storePaths } from '../../../scripts/content-store.mjs';
import {
  contentRoot, resolveContentDir, postsDir, uploadsDir, workingDir, historyRootDir, shelfDisplayPath,
  siteConfigPath, featuredConfigPath, galleryPath, shelfLayoutPath,
} from './paths';
import { resetPostCache } from './posts';
import { resetShelfDisplayCache } from '../archive-wall/config';
import { resetShelfCache } from '../../data/shelf';
import { resetSiteCache } from '../../data/site';

export function siteStore() {
  const store = storePaths(contentRoot(), !resolveContentDir());
  Object.assign(store.locations, {
    posts: postsDir(), uploads: uploadsDir(), working: workingDir(), '.history': historyRootDir(),
    'site.json': siteConfigPath(), 'featured.json': featuredConfigPath(), 'gallery.json': galleryPath(),
    'shelf-display.json': shelfDisplayPath(), 'shelf-layout.json': shelfLayoutPath(),
  });
  return store;
}

export function refreshContent() {
  resetPostCache();
  resetShelfDisplayCache();
  resetShelfCache();
  resetSiteCache();
}
