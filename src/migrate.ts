import { ensureSchema } from './db/schema';

export const migrate = () => ensureSchema();
