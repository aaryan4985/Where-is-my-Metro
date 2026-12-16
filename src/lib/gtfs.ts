import { strFromU8, unzipSync } from 'fflate'

export type MetroStation = { name: string; latitude: number; longitude: number }
export type DelhiMetroNetwork = { stations: string[]; stopLocations: MetroStation[]; fetchedAt: string }

const DELHI_METRO_GTFS_URL =
  'https://raw.githubusercontent.com/reclaimchennai/India_GTFS/main/delhi/metro-india-metro.zip'

function readCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i += 1 } else quoted = !quoted
    } else if (char === ',' && !quoted) { row.push(field); field = ''
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i += 1
      row.push(field); if (row.some(Boolean)) rows.push(row); row = []; field = ''
    } else field += char
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  return rows
}

export async function getDelhiMetroNetwork(signal?: AbortSignal): Promise<DelhiMetroNetwork> {
  const response = await fetch(DELHI_METRO_GTFS_URL, { signal })
  if (!response.ok) throw new Error(`GTFS request failed (${response.status})`)
  const archive = unzipSync(new Uint8Array(await response.arrayBuffer()))
  const stopsFile = archive['stops.txt']
  if (!stopsFile) throw new Error('GTFS data did not include stops.txt')
  const [header, ...rows] = readCsv(strFromU8(stopsFile))
  const nameIndex = header.indexOf('stop_name')
  const latitudeIndex = header.indexOf('stop_lat')
  const longitudeIndex = header.indexOf('stop_lon')
  if (nameIndex < 0) throw new Error('GTFS stops file has no stop_name field')
  const stations = [...new Set(rows.map(row => row[nameIndex]?.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  const seen = new Set<string>()
  const stopLocations = rows.flatMap(row => {
    const name = row[nameIndex]?.trim(), latitude = Number(row[latitudeIndex]), longitude = Number(row[longitudeIndex])
    if (!name || !Number.isFinite(latitude) || !Number.isFinite(longitude) || seen.has(name)) return []
    seen.add(name)
    return [{ name, latitude, longitude }]
  })
  return { stations, stopLocations, fetchedAt: new Date().toISOString() }
}
