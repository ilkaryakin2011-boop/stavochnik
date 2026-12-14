import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
export default defineConfig({plugins:[react(),tailwind()],define:{'process.env.NODE_ENV':'"production"'},
  build:{target:'chrome80',outDir:'android/build/web',emptyOutDir:true,
    lib:{entry:'src/phone.tsx',formats:['iife'],name:'ArenaPhone',fileName:()=> 'phone.js',cssFileName:'phone'}}});
