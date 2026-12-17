import {
  Body,
  Controller,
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
}