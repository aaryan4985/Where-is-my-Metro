import { strFromU8, unzipSync } from 'fflate'

export type MetroStation = { name: string; latitude: number; longitude: number }
export type PlannedRoute = { stations: string[]; lines: string[]; interchanges: number; fare: number | null }
export type DelhiMetroNetwork = { stations: string[]; stopLocations: MetroStation[]; fetchedAt: string; plan: (from: string, to: string) => PlannedRoute | null }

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
  const idIndex = header.indexOf('stop_id')
  const namesById = new Map(rows.map(row => [row[idIndex], row[nameIndex]]))
  const idsByName = new Map<string, string[]>()
  namesById.forEach((name, id) => { if (name) idsByName.set(name.toLowerCase(), [...(idsByName.get(name.toLowerCase()) ?? []), id]) })
  const trips = readCsv(strFromU8(archive['trips.txt'])); const tripHeader = trips.shift() ?? []
  const tripRoutes = new Map(trips.map(row => [row[tripHeader.indexOf('trip_id')], row[tripHeader.indexOf('route_id')]]))
  const times = readCsv(strFromU8(archive['stop_times.txt'])); const timeHeader = times.shift() ?? []
  const tripIndex = timeHeader.indexOf('trip_id'), stopIndex = timeHeader.indexOf('stop_id'), sequenceIndex = timeHeader.indexOf('stop_sequence')
  const byTrip = new Map<string, { stop: string; sequence: number }[]>()
  times.forEach(row => { const trip = row[tripIndex]; if (trip && tripRoutes.has(trip)) byTrip.set(trip, [...(byTrip.get(trip) ?? []), { stop: row[stopIndex], sequence: Number(row[sequenceIndex]) }]) })
  const graph = new Map<string, { to: string; line: string }[]>()
  const addEdge = (from: string, to: string, line: string) => { if (!from || !to || from === to) return; graph.set(from, [...(graph.get(from) ?? []), { to, line }]) }
  const seenPatterns = new Set<string>()
  byTrip.forEach((sequence, trip) => { const line = tripRoutes.get(trip) ?? ''; sequence.sort((a,b) => a.sequence-b.sequence); const named = sequence.map(x => namesById.get(x.stop) ?? ''); const key = `${line}|${named.join('|')}`; if (seenPatterns.has(key)) return; seenPatterns.add(key); for(let i=1;i<named.length;i++){addEdge(named[i-1],named[i],line);addEdge(named[i],named[i-1],line)} })
  const fareRows = readCsv(strFromU8(archive['fare_rules.txt'])); const fareHeader = fareRows.shift() ?? []
  const priceRows = readCsv(strFromU8(archive['fare_attributes.txt'])); const priceHeader = priceRows.shift() ?? []
  const priceById = new Map(priceRows.map(row => [row[priceHeader.indexOf('fare_id')], Number(row[priceHeader.indexOf('price')])]))
  const fares = new Map<string, number>(); fareRows.forEach(row => { const price = priceById.get(row[fareHeader.indexOf('fare_id')]); if (price != null) fares.set(`${row[fareHeader.indexOf('origin_id')]}|${row[fareHeader.indexOf('destination_id')]}`, price) })
  const plan = (from: string, to: string): PlannedRoute | null => {
    const start = [...namesById.values()].find(name => name?.toLowerCase() === from.toLowerCase()), end = [...namesById.values()].find(name => name?.toLowerCase() === to.toLowerCase())
    if (!start || !end) return null; const queue = [start], previous = new Map<string, { station: string; line: string }>(); const visited = new Set([start])
    while(queue.length){const station=queue.shift()!; if(station===end) break; for(const edge of graph.get(station)??[]){if(!visited.has(edge.to)){visited.add(edge.to);previous.set(edge.to,{station,line:edge.line});queue.push(edge.to)}}}
    if(!visited.has(end)) return null; const path=[end], lines:string[]=[]; let cursor=end; while(cursor!==start){const entry=previous.get(cursor)!;path.unshift(entry.station);lines.unshift(entry.line);cursor=entry.station}; const interchanges=lines.reduce((total,line,index)=>index&&line!==lines[index-1]?total+1:total,0)
    const startId=idsByName.get(start.toLowerCase())?.[0],endId=idsByName.get(end.toLowerCase())?.[0]; const fareValue=startId&&endId?(fares.get(`${startId}|${endId}`)??fares.get(`${endId}|${startId}`)):undefined; const fare=typeof fareValue==='number'?fareValue:null
    return { stations:path, lines, interchanges, fare }
  }
  return { stations, stopLocations, fetchedAt: new Date().toISOString(), plan }
}
