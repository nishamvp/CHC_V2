import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { requestUploadSchema } from '@repo/shared';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AttachmentsService } from './attachments.service';

class RequestUploadDto extends createZodDto(requestUploadSchema) {}

@ApiBearerAuth()
@Controller()
export class AttachmentsController {
  constructor(private readonly attachmentsService: AttachmentsService) {}

  @UseGuards(JwtAuthGuard)
  @Post('requests/:requestId/attachments')
  requestUpload(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() body: RequestUploadDto,
    @Req() req,
  ) {
    return this.attachmentsService.requestUpload(
      req.user.organizationId,
      req.user.userId,
      requestId,
      body,
    );
  }
  @UseGuards(JwtAuthGuard)
  @Post('attachments/:id/confirm')
  @HttpCode(200)
  confirm(@Param('id', ParseUUIDPipe) id: string, @Req() req) {
    return this.attachmentsService.confirm(
      req.user.organizationId,
      req.user.userId,
      id,
    );
  }
  @UseGuards(JwtAuthGuard)
  @Get('requests/:requestId/attachments')
  list(@Param('requestId', ParseUUIDPipe) requestId: string, @Req() req) {
    return this.attachmentsService.list(
      req.user.organizationId,
      req.user.userId,
      requestId,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('attachments/:id/download')
  download(@Param('id', ParseUUIDPipe) id: string, @Req() req) {
    return this.attachmentsService.getDownload(
      req.user.organizationId,
      req.user.userId,
      id,
    );
  }
}
