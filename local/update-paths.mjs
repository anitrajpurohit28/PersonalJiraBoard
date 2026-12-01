import path from 'node:path';
import { appSupport } from './storage-paths.mjs';
export { appSupport, supportRoot } from './storage-paths.mjs';
export const updateRoot = path.join(appSupport, 'updates');
export const accountPath = path.join(appSupport, 'account.json');
