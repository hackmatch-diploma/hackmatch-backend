import { migrate } from '../db.js';
import { usingDatabase, fail } from './common.js';
usingDatabase(async db => { await migrate(db); console.log('Database migrations applied'); }).catch(fail);
