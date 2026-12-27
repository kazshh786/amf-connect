import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
export default defineConfig({ root:fileURLToPath(new URL('.',import.meta.url)), plugins:[react()], server:{port:3000,host:'127.0.0.1',proxy:{'/v1':'http://127.0.0.1:5100','/health':'http://127.0.0.1:5100'}}, build:{sourcemap:false} });
