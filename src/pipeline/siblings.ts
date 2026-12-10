import type { IndexedElement } from './capture.ts';
import type { Label } from './label.ts';

/** Identity until the expansion lands. Repeated instances stay as the rater boxed them. */
export function expandRepeatedInstances(label: Label, _elements: IndexedElement[]): Label {
  return label;
}
