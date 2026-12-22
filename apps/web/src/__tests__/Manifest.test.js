/* eslint-env jest */
import fs from 'fs';
import path from 'path';

const SRC = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.webmanifest'), 'utf8'));
const hbs = fs.readFileSync(path.resolve(SRC, '../index.hbs'), 'utf8');

describe('web app manifest', () => {
  it('is installable as a standalone tablet app', () => {
    expect(manifest.name).toBe('CNCjs');
    expect(manifest.short_name).toBeTruthy();
    expect(manifest.display).toBe('standalone');
    expect(manifest.orientation).toBe('any');
    expect(manifest.start_url).toBe('./?ui=tablet');
    expect(manifest.theme_color).toBe('#e6eaed'); // --t-bg of the tablet tokens
  });

  it('ships any and maskable icons that exist on disk with the declared size', () => {
    const purposes = manifest.icons.map((i) => `${i.sizes}:${i.purpose}`);
    expect(purposes).toEqual(expect.arrayContaining(['192x192:any', '512x512:any', '192x192:maskable', '512x512:maskable']));
    manifest.icons.forEach((icon) => {
      const file = path.join(SRC, icon.src);
      expect(fs.existsSync(file)).toBe(true);
      const png = fs.readFileSync(file);
      const [w, h] = icon.sizes.split('x').map(Number);
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([w, h]); // PNG IHDR
    });
  });

  it('declares iOS home screen metadata with a 180px opaque touch icon', () => {
    expect(hbs).toContain('rel="apple-touch-icon"');
    expect(hbs).toContain('apple-mobile-web-app-capable');
    expect(hbs).toContain('apple-mobile-web-app-status-bar-style');
    expect(hbs).toContain('apple-mobile-web-app-title');
    const png = fs.readFileSync(path.join(SRC, 'images/apple-touch-icon-180.png'));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([180, 180]);
    expect(png[25]).toBe(2); // color type RGB, no alpha
  });

  it('has the images folder copied by the build scripts', () => {
    ['build-dev.sh', 'build-prod.sh'].forEach((name) => {
      const script = fs.readFileSync(path.resolve(SRC, '../../../scripts', name), 'utf8');
      expect(script).toMatch(/cp -af apps\/web\/src\/\{[^}]*images[^}]*\}/);
    });
  });
});
