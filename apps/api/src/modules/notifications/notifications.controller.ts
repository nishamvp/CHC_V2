import {
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { NotificationsService } from './notifications.service';

class ListNotificationsDto extends createZodDto(
  z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().uuid().optional(),
  }),
) {}

@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}

  @Get()
  list(@Query() query: ListNotificationsDto, @Req() req) {
    const { organizationId, userId } = req.user;
    return this.service.list(organizationId, userId, query.limit, query.cursor);
  }

  @Get('unread-count')
  unreadCount(@Req() req) {
    return this.service.unreadCount(req.user.organizationId, req.user.userId);
  }

  @Post('read-all')
  markAllRead(@Req() req) {
    return this.service.markAllRead(req.user.organizationId, req.user.userId);
  }

  @Post(':id/read')
  markRead(@Param('id') id: string, @Req() req) {
    return this.service.markRead(req.user.organizationId, req.user.userId, id);
  }
}
