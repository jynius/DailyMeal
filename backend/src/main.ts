import { NestFactory } from '@nestjs/core'
import { ValidationPipe, Logger } from '@nestjs/common'
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger'
import { loadSecretsIntoEnv } from './config/load-secrets'
import { ConfigService } from './config/config.service'
import * as fs from 'fs'

async function bootstrap() {
  const logger = new Logger('Bootstrap')

  // Secrets Manager 값을 process.env 에 먼저 주입한 뒤 AppModule 을 로드한다.
  // (data-source, JwtModule, CryptoService 가 로드 시점에 process.env 를 읽기 때문)
  await loadSecretsIntoEnv()
  const { AppModule } = await import('./app.module.js')

  const app = await NestFactory.create(AppModule)

  // ConfigService 가져오기
  const configService = app.get(ConfigService)

  // 필수 환경 변수 검증
  configService.validateRequiredConfig()

  // CORS 설정 (환경 변수 기반)
  const corsOrigins = configService.getCorsOrigins()
  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  })

  logger.log(`🔒 CORS enabled for: ${corsOrigins.join(', ')}`)

  // 글로벌 API 접두사 설정
  app.setGlobalPrefix('api')

  // 글로벌 검증 파이프
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    })
  )

  // Swagger 설정 (환경 변수로 제어)
  const enableSwagger = configService.get('ENABLE_SWAGGER') === 'true'
  if (enableSwagger) {
    const config = new DocumentBuilder()
      .setTitle('DailyMeal API')
      .setDescription('데일리밀 식단 기록 앱 API 문서')
      .setVersion('1.0')
      .addBearerAuth()
      .build()

    const document = SwaggerModule.createDocument(app, config)
    SwaggerModule.setup('api-docs', app, document)
    logger.log('📚 Swagger documentation enabled at /api-docs')
  }

  // 업로드 폴더 생성 (ConfigService에서 검증된 설정 사용)
  const uploadConfig = configService.getUploadConfig()
  if (!fs.existsSync(uploadConfig.dir)) {
    fs.mkdirSync(uploadConfig.dir, { recursive: true })
    logger.log(`📁 Created upload directory: ${uploadConfig.dir}`)
  }

  // 서버 시작
  const port = configService.get('PORT') || '8000'
  await app.listen(port)

  logger.log(`🚀 DailyMeal API Server running on http://localhost:${port}`)
  logger.log(`🌍 Environment: ${configService.get('NODE_ENV')}`)
  logger.log(`📚 API Documentation: http://localhost:${port}/api-docs`)
}

void bootstrap()
