// The page's only way to reach the app: load/save recipes, read links, save photos, keep the screen on,
// show notifications, keep your API key in Windows secure storage, back up and restore.
const { ipcRenderer, contextBridge } = require('electron');
const call = (name) => (...a) => ipcRenderer.invoke(name, ...a);

contextBridge.exposeInMainWorld('desk', {
  platform: process.platform,
  load: call('data:load'),
  save: call('data:save'),
  recipeFromLink: call('link:recipe'),
  linkInfo: call('link:info'),
  logo: call('logo:get'),
  imageFromUrl: call('image:fromUrl'),
  imageFromBytes: call('image:fromBytes'),
  pickImage: call('image:pick'),
  open: call('open'),
  openFolder: call('folder'),
  awake: call('awake'),
  notify: call('notify'),
  keyStatus: call('key:status'),
  setKey: call('key:set'),
  clearKey: call('key:clear'),
  exportBackup: call('backup:export'),
  importBackup: call('backup:import'),
});
