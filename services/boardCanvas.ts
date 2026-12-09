/** The drawing canvas, for services that live outside React. */
let ref: { current: any } | null = null;

export function setBoardCanvas(next: { current: any }): void {
  ref = next;
}

export function boardCanvas(): any {
  return ref?.current || null;
}
