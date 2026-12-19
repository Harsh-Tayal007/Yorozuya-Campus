import { get, getMany, setMany, delMany, keys } from "idb-keyval"

const CACHE_PREFIX = "mascot_asset_"
const META_PREFIX = "mascot_meta_"
const filename = url => url.split(/[?#]/)[0].split("/").pop()

class AssetCacheManager {
  pending = new Map()

  _getKey(url) {
    // Appwrite file endpoints often end in the same filename ("view").
    return CACHE_PREFIX + url
  }

  _getMetaKey(url) {
    return META_PREFIX + url
  }

  async _read(url) {
    const blob = await get(this._getKey(url))
    if (blob) return blob
    // Reuse legacy entries only when their metadata identifies this exact URL.
    const legacy = filename(url)
    const meta = await get(META_PREFIX + legacy)
    if (meta?.url === url) return get(CACHE_PREFIX + legacy)
  }

  async isCached(url) {
    return !!(await this._read(url).catch(() => null))
  }

  async getCachedAssets() {
    try {
      const metaKeys = (await keys()).filter(k => typeof k === "string" && k.startsWith(META_PREFIX))
      return (await getMany(metaKeys)).filter(Boolean)
    } catch {
      return []
    }
  }

  async deleteAsset(url) {
    try {
      const remove = [this._getKey(url), this._getMetaKey(url)]
      const legacy = filename(url)
      if ((await get(META_PREFIX + legacy))?.url === url) {
        remove.push(CACHE_PREFIX + legacy, META_PREFIX + legacy)
      }
      await delMany(remove)
      return true
    } catch {
      return false
    }
  }

  async clearAll() {
    try {
      const target = (await keys()).filter(k => typeof k === "string" &&
        (k.startsWith(CACHE_PREFIX) || k.startsWith(META_PREFIX)))
      await delMany(target)
      return true
    } catch {
      return false
    }
  }

  getOrDownload(url, name, type) {
    if (!this.pending.has(url)) {
      this.pending.set(url, this._download(url, name, type).finally(() => this.pending.delete(url)))
    }
    return this.pending.get(url)
  }

  async _download(url, name, type) {
    const cached = await this._read(url).catch(() => null)
    if (cached) return cached

    const response = await fetch(url)
    if (!response.ok || response.headers.get("content-type")?.includes("text/html")) {
      throw new Error("Mascot asset unavailable")
    }
    const blob = await response.blob()
    if (!blob.size) throw new Error("Empty mascot asset")

    const meta = {
      url, type, size: blob.size, cachedAt: Date.now(),
      name: name || filename(url).replace(/\.[^.]+$/, "").replaceAll("_", " "),
    }
    try {
      await setMany([[this._getKey(url), blob], [this._getMetaKey(url), meta]])
      window.dispatchEvent(new Event("mascot-cache-changed"))
    } catch {
      // Storage may be full or disabled. Still use the bytes just downloaded.
    }
    return blob
  }

  async load(url, type, loader) {
    if (!/^https?:\/\//i.test(url)) return loader.loadAsync(url)
    const blob = await this.getOrDownload(url, null, type)
    const objectUrl = URL.createObjectURL(blob)
    try {
      return await loader.loadAsync(objectUrl)
    } catch (error) {
      // Allow retry to fetch a fresh copy of a corrupt file.
      await this.deleteAsset(url)
      throw error
    } finally {
      URL.revokeObjectURL(objectUrl)
    }
  }
}

export default new AssetCacheManager()
