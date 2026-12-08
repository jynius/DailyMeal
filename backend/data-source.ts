import 'dotenv/config';
import { DataSource, DataSourceOptions } from 'typeorm';
import { User } from './src/entities/user.entity';
import { UserSettings } from './src/entities/user-settings.entity';
import { MealRecord } from './src/entities/meal-record.entity';
import { Friendship } from './src/entities/friendship.entity';
import { MealShare } from './src/entities/meal-share.entity';
import { ShareTracking } from './src/entities/share-tracking.entity';

// TypeORM CLI가 환경 변수를 올바르게 인식하도록 보장
if (
  !process.env.DB_HOST ||
  !process.env.DB_PORT ||
  !process.env.DB_USERNAME ||
  !process.env.DB_PASSWORD ||
  !process.env.DB_NAME
) {
  throw new Error(
    'Database configuration is incomplete. Please check your .env file.',
  );
}

export const dataSourceOptions: DataSourceOptions = {
  type: 'postgres',
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT, 10),
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  entities: [
    User,
    UserSettings,
    MealRecord,
    Friendship,
    MealShare,
    ShareTracking,
  ],
  // ts-node(CLI): src/db/migrations/*.ts, 빌드 후: dist/src/db/migrations/*.js (dist 의 .d.ts 제외)
  migrations: [
    __dirname +
      (__filename.endsWith('.ts')
        ? '/src/db/migrations/*.ts'
        : '/src/db/migrations/*.js'),
  ],
  synchronize: process.env.NODE_ENV !== 'production',
  logging: process.env.NODE_ENV !== 'production',
};

const dataSource = new DataSource(dataSourceOptions);
export default dataSource;
