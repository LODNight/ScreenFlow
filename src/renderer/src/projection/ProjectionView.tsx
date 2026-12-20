import { useEffect, useRef } from 'react'
import type { ProjectionSignal } from '@shared/ipc'

/**
 * Content-only fullscreen projection surface rendered on the target display.
 * No controls, menus, or chrome; black background while waiting for video; Esc exits safely.
 */
export function ProjectionView() {
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const bridge = window.projectionBridge
    if (!bridge) return

    let pc: RTCPeerConnection | null = null
    let pendingIce: RTCIceCandidateInit[] = []
    let remoteSet = false

    const closePeer = () => {
      pendingIce = []
      remoteSet = false
      if (pc) {
        pc.ontrack = null
        pc.onicecandidate = null
        pc.close()
        pc = null
      }
      if (videoRef.current) videoRef.current.srcObject = null
    }

    const handleSignal = async (signal: ProjectionSignal) => {
      if (signal.type === 'offer') {
        closePeer()
        const nextPc = new RTCPeerConnection({ iceServers: [] })
        pc = nextPc

        nextPc.onicecandidate = (event) => {
          if (event.candidate) {
            void bridge.sendSignal({ type: 'ice', candidate: event.candidate.toJSON() })
          }
        }

        nextPc.ontrack = (event) => {
          const video = videoRef.current
          if (!video) return
          const stream = event.streams[0] ?? new MediaStream([event.track])
          video.srcObject = stream
          void video.play().catch(() => undefined)
        }

        await nextPc.setRemoteDescription({ type: 'offer', sdp: signal.sdp })
        remoteSet = true
        for (const cand of pendingIce.splice(0)) {
          await nextPc.addIceCandidate(cand).catch(() => undefined)
        }

        const answer = await nextPc.createAnswer()
        await nextPc.setLocalDescription(answer)
        if (answer.sdp) {
          await bridge.sendSignal({ type: 'answer', sdp: answer.sdp })
        }
        return
      }

      if (signal.type === 'ice' && pc) {
        if (remoteSet) {
          await pc.addIceCandidate(signal.candidate).catch(() => undefined)
        } else {
          pendingIce.push(signal.candidate)
        }
      }
    }

    const unsub = bridge.onSignal((sig) => void handleSignal(sig))

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void bridge.requestClose()
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('beforeunload', closePeer)

    // Announce readiness so the Control Renderer can begin SDP negotiation.
    void bridge.sendSignal({ type: 'ready' })

    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('beforeunload', closePeer)
      unsub()
      closePeer()
    }
  }, [])

  return (
    <div className="projection-root">
      <video ref={videoRef} className="projection-video" autoPlay muted playsInline />
    </div>
  )
}
