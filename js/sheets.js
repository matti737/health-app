// Bottom sheets shared by the tabs (markup in index.html). One sheet is open at a time; the overlay, any
// [data-close] button and switching tabs close it. Tabs can register cleanup (e.g. stopping the camera).
import { $ } from './util.js';

const cleanups = [];
export const onSheetChange = fn => cleanups.push(fn);

export function openSheet(id) {
  cleanups.forEach(fn => fn());
  document.querySelectorAll('.sheet.open').forEach(s => s.classList.remove('open'));
  $('#overlay').classList.add('open');
  $(id).classList.add('open');
  $(id).scrollTop = 0;
}
export function closeSheets() {
  cleanups.forEach(fn => fn());
  document.querySelectorAll('.sheet.open').forEach(s => s.classList.remove('open'));
  $('#overlay').classList.remove('open');
}
$('#overlay').onclick = closeSheets;
document.querySelectorAll('[data-close]').forEach(b => b.onclick = closeSheets);
window.addEventListener('hashchange', closeSheets);

// Shrinks a photo (File or Blob) to at most `max` px on its long side; returns base64 JPEG without the prefix.
export function resizeImage(file, max, q) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', q).split(',')[1]);
    };
    img.onerror = e => { URL.revokeObjectURL(url); rej(e); };
    img.src = url;
  });
}
