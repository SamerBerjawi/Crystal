import * as fs from 'fs';
import * as path from 'path';
import type { PluginOption } from 'vite';

type RawIconNode = [string, Record<string, string | number>];

interface CatalogData {
  version: string;
  indexJson: string;
  shards: Map<string, string>;
}

const DEFAULT_PACKAGE_DIR = path.resolve(process.cwd(), 'node_modules/@hugeicons/core-free-icons');

export const getHugeiconsCatalogVersion = (packageDir = DEFAULT_PACKAGE_DIR): string => {
  const pkgPath = path.join(packageDir, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
  return pkg.version || '0.0.0';
};

export const shardForIconName = (name: string): string => {
  const ch = name.charAt(0).toLowerCase();
  return ch >= 'a' && ch <= 'z' ? ch : '_';
};

// Convert JS object-literal keys in hugeicons ESM modules to valid JSON without touching quoted strings.
const jsArrayToJson = (arraySource: string): string =>
  arraySource.replace(
    /"(?:\\.|[^"\\])*"|([{,]\s*)([a-zA-Z_][a-zA-Z0-9_]*)(\s*:)/g,
    (match, prefix?: string, key?: string, suffix?: string) => (key ? `${prefix}"${key}"${suffix}` : match)
  );

const buildCatalogData = (packageDir = DEFAULT_PACKAGE_DIR): CatalogData => {
  const version = getHugeiconsCatalogVersion(packageDir);
  const esmDir = path.join(packageDir, 'dist/esm');
  const indexContent = fs.readFileSync(path.join(esmDir, 'index.js'), 'utf8');

  const fileNames = new Set<string>();
  for (const line of indexContent.split('\n')) {
    const match = line.match(/from '\.\/([^']+)\.js'/);
    if (match) fileNames.add(match[1]);
  }

  const iconsByName = new Map<string, RawIconNode[]>();
  for (const fileName of fileNames) {
    const src = fs.readFileSync(path.join(esmDir, `${fileName}.js`), 'utf8');
    const start = src.indexOf('[');
    const end = src.lastIndexOf(']');
    if (start === -1 || end === -1) continue;

    const nodes = JSON.parse(jsArrayToJson(src.slice(start, end + 1))) as RawIconNode[];
    const cleaned: RawIconNode[] = nodes.map(([tag, attrs]) => {
      const rest: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'key') continue;
        rest[k] = v;
      }
      return [tag, rest];
    });

    const baseName = fileName.replace(/Icon$/, '');
    if (!iconsByName.has(baseName)) {
      iconsByName.set(baseName, cleaned);
    }
  }

  const sortedNames = Array.from(iconsByName.keys()).sort((a, b) => a.localeCompare(b));
  const grouped = new Map<string, Record<string, RawIconNode[]>>();

  for (const name of sortedNames) {
    const shard = shardForIconName(name);
    let bucket = grouped.get(shard);
    if (!bucket) {
      bucket = {};
      grouped.set(shard, bucket);
    }
    bucket[name] = iconsByName.get(name)!;
  }

  const shards = new Map<string, string>();
  for (const [shard, bucket] of grouped.entries()) {
    shards.set(shard, JSON.stringify(bucket));
  }

  return {
    version,
    indexJson: JSON.stringify(sortedNames),
    shards,
  };
};

/**
 * Serves (in dev) and emits (in build) the full @hugeicons/core-free-icons catalog
 * as a compact index JSON plus 26 letter-sharded JSON files under assets/hugeicons/<version>/.
 * Icons are loaded lazily only when searched in IconPicker or referenced by saved data.
 */
export const emitHugeiconsCatalog = (): PluginOption => {
  const version = getHugeiconsCatalogVersion();
  const basePath = `/assets/hugeicons/${version}`;
  let cached: CatalogData | null = null;

  const ensureCatalog = (): CatalogData => {
    if (!cached) {
      cached = buildCatalogData();
    }
    return cached;
  };

  return {
    name: 'emit-hugeicons-catalog',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split('?')[0];
        if (!url || !url.startsWith(`${basePath}/`)) return next();

        if (url === `${basePath}/index.json`) {
          const data = ensureCatalog();
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          res.end(data.indexJson);
          return;
        }

        const shardMatch = url.match(new RegExp(`^${basePath}/shards/([a-z_])\\.json$`));
        if (shardMatch) {
          const data = ensureCatalog();
          const body = data.shards.get(shardMatch[1]);
          if (body) {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            res.end(body);
            return;
          }
          res.statusCode = 404;
          res.end('Not found');
          return;
        }

        next();
      });
    },
    generateBundle() {
      const data = ensureCatalog();
      const assetPrefix = `assets/hugeicons/${data.version}`;
      this.emitFile({
        type: 'asset',
        fileName: `${assetPrefix}/index.json`,
        source: data.indexJson,
      });
      for (const [shard, json] of data.shards.entries()) {
        this.emitFile({
          type: 'asset',
          fileName: `${assetPrefix}/shards/${shard}.json`,
          source: json,
        });
      }
    },
  };
};
