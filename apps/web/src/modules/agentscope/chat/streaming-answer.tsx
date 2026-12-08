import { useEffect, useRef, useState } from 'react'
import { ApiError } from '@/lib/api-client'
import type { RunView } from '../api/generated'
import { readRunEvents } from '../api/workbench'
import { MessageBubble } from './message-bubble'

export function StreamingAnswer({
  workspaceId,
  turn,
}: {
  workspaceId: string
  turn: RunView
}) {
  const [answer, setAnswer] = useState('')
  const cursor = useRef(0)
  const runId = turn.id

  useEffect(() => {
    const controller = new AbortController()
    async function connect() {
      while (!controller.signal.aborted) {
        try {
          await readRunEvents(
            workspaceId,
            runId,
            cursor.current,
            controller.signal,
            (event) => {
              if (controller.signal.aborted || event.sequence <= cursor.current)
                return
              cursor.current = event.sequence
              if (
                event.kind === 'text' &&
                typeof event.data.text === 'string'
              ) {
                const chunk = event.data.text
                setAnswer((text) => text + chunk)
              }
            }
          )
        } catch (error) {
          if (controller.signal.aborted) return
          if (
            error instanceof ApiError &&
            [401, 403, 404].includes(error.status)
          ) {
            setAnswer('')
            return
          }
        }
        if (controller.signal.aborted) return
        await new Promise((resolve) => window.setTimeout(resolve, 1200))
      }
    }
    void connect()
    return () => controller.abort()
  }, [workspaceId, runId])

  return answer ? <MessageBubble role='assistant' text={answer} /> : null
}
