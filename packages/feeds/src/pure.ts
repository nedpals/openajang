export {
  ATOM_MEDIA_TYPE,
  ATOM_NAMESPACE,
  DEFAULT_RECENT_DAYS,
  DEFAULT_MAX_FEED_ENTRIES,
  DEFAULT_MAX_PARSE_CHARACTERS,
  DEFAULT_MAX_PARSE_ENTRIES,
  DEFAULT_MAX_XML_DEPTH,
  DEFAULT_MAX_NAMESPACE_DECLARATIONS,
  FeedParseError
} from './types.js';

export type {
  AtomFeedAuthor,
  AtomFeedConfig,
  FeedEntryInput,
  RenderAtomFeedOptions,
  RenderedAtomFeed,
  FeedSelectionOptions,
  FeedSelectionResult,
  FeedParseErrorCode,
  FeedIssueSeverity,
  FeedIssue,
  AtomLink,
  EntryIdStatus,
  FeedRole,
  ParsedAtomEntry,
  ParsedAtomFeed,
  ParseAtomFeedOptions
} from './types.js';

export { formatEventSummary } from './summary.js';

export {
  isRfc3339Date,
  isRfc3339DateTime,
  escapeXml,
  toUtcSeconds,
  feedUpdatedAt,
  selectFeedEntries,
  renderAtomFeed
} from './producer.js';

export {
  looksLikeAtomXml,
  parseAtomFeed
} from './parser.js';
