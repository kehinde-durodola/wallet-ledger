import { existsSync } from 'fs';
import { resolve } from 'path';

const envTestPath = resolve(process.cwd(), '.env.test');
if (existsSync(envTestPath)) {
  process.loadEnvFile(envTestPath);
}
