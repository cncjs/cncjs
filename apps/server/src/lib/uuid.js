import { randomUUID } from 'crypto';

// Replaces the `uuid` package: Node's built-in generator creates RFC 4122 v4 ids.
export const v4 = () => randomUUID();
