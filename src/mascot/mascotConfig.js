import { animationUrls } from "./UIController.js"

export function readInteractions(value) {
  try {
    const data = typeof value === "string" ? JSON.parse(value) : value
    return data && typeof data === "object" && !Array.isArray(data) ? data : {}
  } catch {
    return {}
  }
}

export function interactionAssets(defaults, characters) {
  const urls = new Set()
  const global = readInteractions(defaults.interaction_config)
  for (const zone of ["welcome", "head", "chest", "belly", "crotch", "legs", "hide"]) {
    const url = global[zone]?.animation ?? defaults["interaction_" + zone]
    if (url) urls.add(url)
  }
  for (const config of [global, ...characters.map(item => readInteractions(item.interaction_config))]) {
    for (const zone of Object.values(config)) {
      if (zone?.animation) urls.add(zone.animation)
      if (zone?.audio) urls.add(zone.audio)
    }
  }
  return urls
}

export function defaultAssetPatch(defaults, item) {
  if (!item.fileUrl) return null
  if (item.type === "character") return { default_character: item.fileUrl }
  if (item.type !== "animation") return null
  const current = animationUrls(defaults.default_animations)
  const next = current.includes(item.fileUrl)
    ? current.filter(url => url !== item.fileUrl)
    : [...current, item.fileUrl]
  return { default_animations: JSON.stringify(next) }
}
