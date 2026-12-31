import { useEffect } from 'react';
import { useStatus } from '../context/StatusContext';
import { useRealtime } from './realtime-provider';

export function RealtimeIndicator() {
  const { connectionState, isOnline } = useRealtime();
  const { setRealtimeState } = useStatus();

  useEffect(() => {
    if (!isOnline) {
      setRealtimeState('OFFLINE');
      return;
    }
    switch (connectionState) {
      case 'CONNECTED':
        setRealtimeState('CONNECTED');
        break;
      case 'CONNECTING':
        setRealtimeState('CONNECTING');
        break;
      case 'RECONNECTING':
        setRealtimeState('RECONNECTING');
        break;
      case 'FAILED':
        setRealtimeState('FAILED');
        break;
      case 'DISCONNECTED':
      default:
        setRealtimeState('DISCONNECTED');
        break;
    }
  }, [connectionState, isOnline, setRealtimeState]);

  if (!isOnline) {
    return (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 11,
          fontWeight: 500,
          color: 'var(--color-red)',
          padding: '2px 8px',
          borderRadius: 12,
          backgroundColor: 'rgba(229, 57, 53, 0.12)',
          border: '1px solid rgba(229, 57, 53, 0.3)',
        }}
        title="Client is offline. Local mutations disabled."
      >
        <span
          style={{
            width: 6,
            height: 6,
            borderRadius: '50%',
            backgroundColor: 'var(--color-red)',
          }}
        />
        Offline
      </span>
    );
  }

  switch (connectionState) {
    case 'CONNECTED':
      return (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 11,
            fontWeight: 500,
            color: 'var(--color-green, #4caf50)',
            padding: '2px 8px',
            borderRadius: 12,
            backgroundColor: 'rgba(76, 175, 80, 0.12)',
            border: '1px solid rgba(76, 175, 80, 0.3)',
          }}
          title="Connected to backend event sync"
        >
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              backgroundColor: 'var(--color-green, #4caf50)',
            }}
          />
          Live
        </span>
      );
    case 'CONNECTING':
    case 'RECONNECTING':
      return (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 11,
            fontWeight: 500,
            color: 'var(--color-orange)',
            padding: '2px 8px',
            borderRadius: 12,
            backgroundColor: 'rgba(255, 138, 0, 0.12)',
            border: '1px solid rgba(255, 138, 0, 0.3)',
          }}
          title="Reconnecting to backend"
        >
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              backgroundColor: 'var(--color-orange)',
            }}
          />
          Syncing…
        </span>
      );
    case 'FAILED':
    case 'DISCONNECTED':
    default:
      return (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 11,
            fontWeight: 500,
            color: 'var(--color-slate)',
            padding: '2px 8px',
            borderRadius: 12,
            backgroundColor: 'rgba(139, 143, 152, 0.12)',
            border: '1px solid rgba(139, 143, 152, 0.3)',
          }}
          title="Event synchronization paused"
        >
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              backgroundColor: 'var(--color-slate)',
            }}
          />
          Paused
        </span>
      );
  }
}
