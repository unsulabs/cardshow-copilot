// Holds the active shop: the live business, or one of the switchable demo businesses.
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Shop } from './shop.mjs';
import { fail } from './errors.mjs';
import { PRESETS, presetList, seedDemo } from './demo.mjs';

export class ShopManager {
  constructor({ dataDir, demo = false, preset } = {}) {
    this.dataDir = dataDir;
    this.demo = demo;
    this.generation = 0;
    mkdirSync(dataDir, { recursive: true });
    if (demo) {
      this.demoDir = join(dataDir, 'demo');
      mkdirSync(this.demoDir, { recursive: true });
      const saved = existsSync(join(this.demoDir, 'active.json')) ? JSON.parse(readFileSync(join(this.demoDir, 'active.json'), 'utf8')).preset : null;
      this.switchDemo(preset || (Object.hasOwn(PRESETS,saved)?saved:'kanto-vault-collectibles'));
    } else {
      this.file = join(dataDir, 'shop.db');
      if (!existsSync(this.file)) throw fail.notFound('No shop yet in ' + dataDir + '. Run: node scripts/apply-business-profile.mjs --profile business-profile.json --rules operating-rules.md --data-dir ' + dataDir);
      this.shop = Shop.open(this.file);
    }
  }

  get mode() { return this.demo ? 'demo' : 'live'; }

  demoFile(preset) { return join(this.demoDir, preset + '.db'); }

  credentials() {
    if (!this.demo || this.shop.profile.trade) return null;
    const f = this.file + '.credentials.json';
    return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
  }

  switchDemo(preset, { reset = false } = {}) {
    if (!this.demo) throw fail.forbidden('Switching businesses is only available in demo mode');
    if (!Object.hasOwn(PRESETS,preset) && !['prime-cut-butcher','golden-rooster-poultry','green-valley-produce'].includes(preset)) throw fail.bad('Unknown demo business "' + preset + '". Choose one of: ' + Object.keys(PRESETS).join(', '));
    if(this.shop?.profile.trade&&!Object.hasOwn(PRESETS,preset))throw fail.bad('Select a CardShow demo');
    const file = this.demoFile(preset);
    const today = new Date().toISOString().slice(0, 10);
    let fresh = false;
    if (!reset && existsSync(file)) {
      const probe = Shop.open(file);
      fresh = Boolean(probe.profile.trade) || probe.meta('demo_seeded_on') === today;
      probe.close();
    }
    if (this.shop) this.shop.close();
    if (!fresh) {
      const { shop } = seedDemo(file, preset);
      shop.setMeta('demo_seeded_on', today);
      shop.close();
    }
    this.shop = Shop.open(file);
    this.file = file;
    this.preset = preset;
    this.generation += 1;
    writeFileSync(join(this.demoDir, 'active.json'), JSON.stringify({ preset }));
    return { preset, business: this.shop.profile.business.name, reseeded: !fresh };
  }

  presets() { return this.demo ? presetList().map((p) => ({ ...p, active: p.id === this.preset })) : []; }

  /** Restores a backup into a new file, keeps the previous database as a dated copy, and swaps. */
  restore(backup) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const tmp = this.file + '.restore-' + stamp;
    const restored = Shop.restoreInto(tmp, backup);
    restored.close();
    this.shop.close();
    for (const ext of ['-wal', '-shm']) rmSync(this.file + ext, { force: true });
    renameSync(this.file, this.file + '.before-restore-' + stamp);
    renameSync(tmp, this.file);
    this.shop = Shop.open(this.file);
    this.generation += 1;
    return { restored: true, previousCopy: this.file + '.before-restore-' + stamp };
  }

  close() { this.shop?.close(); }
}
