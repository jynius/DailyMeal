import {
  Controller,
  Get,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AppService } from './app.service';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly dataSource: DataSource,
  ) {}

  /** 배포/모니터링용 헬스 체크 (인증 불필요): GET /api/health */
  @Get('health')
  async health() {
    try {
      await this.dataSource.query('SELECT 1');
    } catch {
      throw new ServiceUnavailableException({ status: 'error', db: 'down' });
    }
    return { status: 'ok', db: 'up', uptime: Math.round(process.uptime()) };
  }

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('geocode/reverse')
  async reverseGeocode(@Query('lat') lat: string, @Query('lon') lon: string) {
    return this.appService.reverseGeocode(parseFloat(lat), parseFloat(lon));
  }
}
