import { All, Controller, Req, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { AuthRequest } from '../../modules/authentication/auth.context';
import { AuthGuard } from '../../modules/authentication/auth.guard';
import { ManagementApi } from './api.service';

@Controller('api/v1')
@UseGuards(AuthGuard)
export class ApiController {
  constructor(private readonly api: ManagementApi) {}
  @All('*path') async handle(@Req() request: AuthRequest, @Res() response: Response) {
    const body = await this.api.execute(
      request.method,
      request.originalUrl.split('?')[0],
      request.query,
      request.body,
      request,
    );
    response.status(request.method === 'POST' ? 201 : 200).json(body);
  }
}
