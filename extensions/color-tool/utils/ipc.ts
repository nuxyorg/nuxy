import { invokeExtensionIpc } from '@nuxyorg/extension-sdk'

export const EXT_ID = 'com.nuxy.color-tool'

export function invoke<T = unknown>(channel: string, payload?: unknown): Promise<T> {
  return invokeExtensionIpc<T>(EXT_ID, channel, payload)
}
