import type { AppLocale } from '../domain/entities';
import { enMessages } from './en';
import { viMessages, type MessagesDictionary } from './vi';

export function getMessages(locale: AppLocale): MessagesDictionary {
  return locale === 'en' ? enMessages : viMessages;
}

export type { MessagesDictionary };
