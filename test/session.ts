import { GraphSession, type FileView, type GraphSessionOptions } from '../src/core/graphSession';
import type { DiffRequest } from '../src/core/revision';
import type { ReviewStart } from '../src/core/reviewNavigator';
import type { HostMessage } from '../src/protocol';

/** A session and everything it asked of its host, in order. */
export interface RecordedSession {
  readonly session: GraphSession;
  readonly messages: HostMessage[];
  readonly diffs: DiffRequest[];
  readonly copied: string[];
  readonly reviews: ReviewStart[];
  readonly shown: FileView[];
  readonly opened: string[];
}

/** `onPost` runs after each message is recorded. */
export function startSession(options: GraphSessionOptions, onPost?: (message: HostMessage) => void): RecordedSession {
  const recorded: Omit<RecordedSession, 'session'> = { messages: [], diffs: [], copied: [], reviews: [], shown: [], opened: [] };
  const record =
    <T>(into: T[]) =>
    (value: T): Promise<void> => {
      into.push(value);
      return Promise.resolve();
    };
  const session = new GraphSession(options, {
    post: (message) => {
      recorded.messages.push(message);
      onPost?.(message);
    },
    openDiff: record(recorded.diffs),
    copy: record(recorded.copied),
    startReview: record(recorded.reviews),
    showFile: record(recorded.shown),
    openExternal: record(recorded.opened),
  });
  return { session, ...recorded };
}
