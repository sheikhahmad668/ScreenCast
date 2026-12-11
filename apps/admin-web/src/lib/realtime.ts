'use client';
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import { RT } from '@screencast/shared-types';
import { API_PUBLIC_URL, getAccessToken, onTokenChange } from './api';

/**
 * Subscribes the dashboard to its organization's realtime channel. Events are used as
 * invalidation hints (debounced) so the UI re-fetches aggregated data instead of
 * streaming every device update into the browser.
 */
export function useRealtime() {
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    let socket: Socket | null = null;
    const invalidate = (key: string[], delay = 400) => {
      const k = key.join('/');
      if (timers.current.has(k)) return;
      timers.current.set(k, setTimeout(() => {
        timers.current.delete(k);
        qc.invalidateQueries({ queryKey: key });
      }, delay));
    };
    const connect = (token: string | null) => {
      socket?.close();
      if (!token) return;
      socket = io(`${API_PUBLIC_URL}/admin`, { path: '/realtime', auth: { token }, transports: ['websocket'] });
      socket.on('connect', () => setConnected(true));
      socket.on('disconnect', () => setConnected(false));
      socket.on(RT.DEVICE_STATUS, () => {
        invalidate(['devices']);
        invalidate(['analytics']);
      });
      socket.on(RT.TARGET_UPDATE, (e: { broadcastId: string }) => {
        invalidate(['broadcast', e.broadcastId]);
        invalidate(['analytics']);
      });
      socket.on(RT.BROADCAST_UPDATE, (e: { broadcastId: string }) => {
        invalidate(['broadcast', e.broadcastId], 100);
        invalidate(['broadcasts']);
        invalidate(['analytics']);
      });
      socket.on('notification', () => invalidate(['notifications'], 100));
    };
    connect(getAccessToken());
    const off = onTokenChange(connect);
    return () => {
      off();
      socket?.close();
    };
  }, [qc]);
  return connected;
}
