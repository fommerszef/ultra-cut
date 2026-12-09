/**
 * @description Declare event types for listening with listenTS() and dispatching with dispatchTS()
 */
export type EventTS = {
  /** Progress reporting for long operations (section 4.1). */
  progress: {
    pct: number;
    message: string;
  };
};
