import { rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const configDirectory = path.dirname(fileURLToPath(import.meta.url));

export default ({ mode }) => ({
  plugins: [{
    name: 'exclude-release-diagnostic-page',
    apply: 'build',
    writeBundle(outputOptions) {
      const outputDirectory = outputOptions.dir || path.resolve(configDirectory, 'dist');
      rmSync(path.join(outputDirectory, 'react-418-diagnostic.html'), { force: true });
    },
  }],
  optimizeDeps: {
    noDiscovery: true,
    include: ['react', 'react-dom/client', 'react-router-dom', 'lucide-react'],
  },
  server: {
    proxy: {
      '/api': {
        target: mode === 'pos-test'
          ? `http://127.0.0.1:${process.env.POS_TEST_PORT || 5001}`
          : 'http://localhost:5000',
        changeOrigin: true,
      },
    },
    watch: {
      ignored: ['**/node_modules/**', '**/.preview-harness/**', '**/.preview-harness/edge-profile/**'],
    },
  },
});
