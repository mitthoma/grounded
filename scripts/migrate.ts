import { connectForScripts, migrate } from '../engine/db';

const { db, where } = await connectForScripts();
try {
  const applied = await migrate(db);
  console.log(`${where}: ${applied.length ? `applied ${applied.join(', ')}` : 'nothing to apply'}`);
} finally {
  await db.close();
}
