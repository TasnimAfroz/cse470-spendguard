import { IsBase64, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import { ReceiptState } from '../common/enums';

export const RECEIPT_MIME_TYPES = ['image/png', 'image/jpeg'];
export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

/** The View sends the image as base64 inside JSON (simple, no multipart plugin needed). */
export class UploadReceiptDto {
  @IsUUID()
  transactionId: string;

  @IsString()
  @Length(1, 120)
  fileName: string;

  @IsIn(RECEIPT_MIME_TYPES, { message: 'The receipt must be a PNG or JPEG image' })
  mimeType: string;

  @IsBase64()
  @MaxLength(Math.ceil((MAX_RECEIPT_BYTES * 4) / 3) + 4, { message: 'The image must be at most 5 MB' })
  dataBase64: string;
}

export class ReceiptQueryDto {
  @IsOptional()
  @IsIn(Object.values(ReceiptState))
  state?: ReceiptState;
}

export class ReviewReceiptDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class RejectReceiptDto {
  @IsString()
  @Length(3, 300, { message: 'Give a reason of 3–300 characters' })
  note: string;
}
