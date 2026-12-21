import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, StreamableFile } from '@nestjs/common';
import { AuthUser, CurrentUser } from '../common/auth.decorators';
import { ReceiptQueryDto, RejectReceiptDto, ReviewReceiptDto, UploadReceiptDto } from './receipts.dto';
import { ReceiptsService } from './receipts.service';

/**
 * CONTROLLER – /api/receipts (F14 upload & compliance, F15 OCR result).
 * Open to every logged-in user; the service limits each person to their own charges,
 * managers to their department and finance to the whole company.
 */
@Controller('receipts')
export class ReceiptsController {
  constructor(private readonly service: ReceiptsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ReceiptQueryDto) {
    return this.service.list(user, q.state);
  }

  @Get('compliance')
  compliance(@CurrentUser() user: AuthUser) {
    return this.service.compliance(user);
  }

  @Post()
  upload(@CurrentUser() user: AuthUser, @Body() dto: UploadReceiptDto) {
    return this.service.upload(user, dto);
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.detail(user, id);
  }

  @Get(':id/file')
  async file(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.service.file(user, id);
    return new StreamableFile(r.data, { type: r.mimeType, disposition: `inline; filename="${r.fileName.replace(/[^\w.-]/g, '_')}"` });
  }

  @Post(':id/approve')
  @HttpCode(200)
  approve(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewReceiptDto) {
    return this.service.approve(user, id, dto.note);
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectReceiptDto) {
    return this.service.reject(user, id, dto.note);
  }
}
