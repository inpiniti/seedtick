import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { type Connect, type Plugin, defineConfig, loadEnv } from 'vite';
import { createLoginHandler } from './api/login';

type EnvSource = Record<string, string | undefined>;

function readLoginEnv(source: EnvSource) {
  return {
    supabaseUrl: source.SUPABASE_URL || source.VITE_SUPABASE_URL,
    supabaseAnonKey: source.SUPABASE_ANON_KEY || source.VITE_SUPABASE_ANON_KEY,
    supabaseServiceRoleKey: source.SUPABASE_SERVICE_ROLE_KEY,
    authTokenSecret: source.AUTH_TOKEN_SECRET,
  };
}

function attachLoginMiddleware(middlewares: Connect.Server, readEnv: () => EnvSource) {
  middlewares.use('/api/login', (req, res) => {
    const handler = createLoginHandler({ getEnv: () => readLoginEnv(readEnv()) });
    if ((req.method ?? '').toUpperCase() !== 'POST') {
      void handler({ method: req.method, body: undefined }, res);
      return;
    }
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      raw += chunk;
    });
    req.on('end', () => {
      let body: unknown;
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        body = raw;
      }
      void handler({ method: req.method, body }, res);
    });
  });
}

/** 로컬 `vite dev` / `vite preview`에서도 배포 환경과 같은 `/api/login` 아이디 로그인을 제공한다. */
function loginApiDevPlugin(readEnv: () => EnvSource): Plugin {
  return {
    name: 'agent-board-login-api-dev',
    configureServer(server) {
      attachLoginMiddleware(server.middlewares, readEnv);
    },
    configurePreviewServer(server) {
      attachLoginMiddleware(server.middlewares, readEnv);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), tailwindcss(), loginApiDevPlugin(() => env)],
    server: {
      port: 5178,
    },
  };
});
