import { useEffect, useState } from "react"

import { errorMessage } from "@/lib/api"
import { revealApiKey } from "@/lib/api-keys"

export function useRevealedKey(id: string): { secret: string | null; error: string | null } {
  const [secret, setSecret] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    revealApiKey(id)
      .then((plaintext) => {
        if (active) setSecret(plaintext)
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause))
      })
    return () => {
      active = false
    }
  }, [id])

  return { secret, error }
}
