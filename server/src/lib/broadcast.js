import { calculateLiveMetrics } from '../routes/metrics.js';

/**
 * Emit the primary resource event immediately and recompute/broadcast
 * overview metrics asynchronously without blocking the HTTP response.
 */
export function broadcastRealtimeUpdate(io, eventName, payload) {
  if (!io) return;

  io.emit(eventName, payload);

  setImmediate(() => {
    calculateLiveMetrics()
      .then((liveMetrics) => {
        io.emit('metrics:updated', liveMetrics);
      })
      .catch((err) => {
        console.error('Failed to broadcast updated metrics:', err);
      });
  });
}
