export type DelhiMetroStatus = {
  generatedIso: string
  alerts: number
  sourceAvailable: boolean
}

// Reclaim City publishes GTFS-Realtime service alerts compiled from DMRC's
// public notices. DMRC does not expose public vehicle-position data.
const DELHI_STATUS_URL = 'https://metro.reclaim.city/rt/delhi/status.json'

export async function getDelhiMetroStatus(signal?: AbortSignal): Promise<DelhiMetroStatus> {
  const response = await fetch(DELHI_STATUS_URL, { signal })
  if (!response.ok) throw new Error(`Delhi Metro status request failed (${response.status})`)
  const payload: { generated_iso?: string; alerts?: number; ok?: boolean } = await response.json()
  return {
    generatedIso: payload.generated_iso ?? new Date().toISOString(),
    alerts: payload.alerts ?? 0,
    sourceAvailable: payload.ok ?? true,
  }
}
