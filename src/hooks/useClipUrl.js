import { useEffect, useState } from 'react'

export function useClipUrl(blob) {
  const [entry, setEntry] = useState(null)
  useEffect(() => {
    if (!blob) return undefined
    const url = window.URL.createObjectURL(blob)
    setEntry({ blob, url })
    return () => window.URL.revokeObjectURL(url)
  }, [blob])
  return entry?.blob === blob ? entry?.url : ''
}
