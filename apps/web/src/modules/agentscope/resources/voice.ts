import { useEffect, useState } from 'react'
import type { VoiceData } from '../api/generated'

export function useSpeechVoices() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  useEffect(() => {
    const speech = window.speechSynthesis
    if (!speech) return
    const refresh = () => setVoices(speech.getVoices())
    refresh()
    speech.addEventListener('voiceschanged', refresh)
    return () => speech.removeEventListener('voiceschanged', refresh)
  }, [])
  return voices
}

export function speak(text: string, profile: VoiceData) {
  const speech = window.speechSynthesis
  if (!speech) return
  speech.cancel()
  const request = new SpeechSynthesisUtterance(text)
  request.lang = profile.language ?? 'zh-CN'
  request.rate = profile.rate ?? 1
  request.voice =
    speech.getVoices().find((voice) => voice.voiceURI === profile.voice) ?? null
  speech.speak(request)
}
