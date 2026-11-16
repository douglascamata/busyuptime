/** A device input event. */
type BusyInputEvent =
  | {
      readonly key: 'encoder'
      readonly action: 'clockwise' | 'counterclockwise'
      readonly delta: 1 | -1
    }
  | {
      readonly key: 'ok' | 'start' | 'back'
      readonly action: 'press' | 'release' | 'short' | 'long' | 'repeat'
    }

/** Detaches the handler. The runtime may stop the app once nothing else keeps it alive. */
type BusyUnbind = () => void

/**
 * Subscribes to device input. Throws a TypeError on an unknown type, or when a handler is already attached.
 * @param type - Only 'input' is accepted.
 */
declare function listen(
  type: 'input',
  handler: (event: BusyInputEvent) => void,
): BusyUnbind
