import 'dotenv/config';
import {
  SecretsManagerClient,
  GetSecretValueCommand,
} from '@aws-sdk/client-secrets-manager';

/**
 * AWS Secrets Manager 값을 process.env 에 주입한다.
 *
 * Nest 모듈(TypeORM data-source, JwtModule, CryptoService 등)은 import/생성 시점에
 * process.env 를 읽기 때문에, AppModule 을 import 하기 전에 호출해야 한다 (main.ts 참고).
 *
 * - USE_SECRETS_MANAGER=true 이고 NODE_ENV=production 일 때만 동작
 * - Secrets Manager 값이 .env 값보다 우선한다
 * - 로드 실패 시 프로세스를 종료한다 (불완전한 설정으로 기동 방지)
 */
export async function loadSecretsIntoEnv(): Promise<void> {
  if (process.env.USE_SECRETS_MANAGER !== 'true') return;

  if (process.env.NODE_ENV !== 'production') {
    console.log('Secrets Manager: Skipping in non-production environment.');
    return;
  }

  const secretName = process.env.SECRETS_MANAGER_SECRET_NAME;
  if (!secretName) {
    console.error(
      'Secrets Manager: USE_SECRETS_MANAGER is true but SECRETS_MANAGER_SECRET_NAME is not defined',
    );
    process.exit(1);
  }

  const region = process.env.AWS_REGION || 'ap-northeast-2';
  const client = new SecretsManagerClient({ region });

  try {
    const data = await client.send(
      new GetSecretValueCommand({ SecretId: secretName }),
    );
    if (!data.SecretString) {
      throw new Error('SecretString is empty');
    }
    const values = JSON.parse(data.SecretString) as Record<string, unknown>;
    for (const [key, value] of Object.entries(values)) {
      process.env[key] = String(value);
    }
    console.log(
      `Secrets Manager: Loaded ${Object.keys(values).length} keys from ${secretName}`,
    );
  } catch (error) {
    console.error('Secrets Manager: Error retrieving secrets:', error);
    process.exit(1);
  }
}

/** 필수 비밀 값이 없으면 기본값으로 대체하지 않고 즉시 실패한다. */
export function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}
