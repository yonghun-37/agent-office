export const notificationPermissionChanged = 'agent-office-notification-permission'

export function openViewerNotifications(url: string) {
  if (!('Notification' in window) || !('EventSource' in window)) return () => {}
  let stream: EventSource | undefined
  const update = () => {
    if (Notification.permission !== 'granted') {
      stream?.close()
      stream = undefined
      return
    }
    if (stream) return
    stream = new EventSource(url)
    stream.addEventListener('notification', (event: MessageEvent<string>) => {
      if (Notification.permission !== 'granted') return update()
      try {
        const message = JSON.parse(event.data)
        if (typeof message.title === 'string' && typeof message.body === 'string')
          new Notification(message.title, { body: message.body.slice(0, 512) })
      } catch {
        /* Browser or operating-system notification service unavailable. */
      }
    })
  }
  update()
  window.addEventListener(notificationPermissionChanged, update)
  window.addEventListener('focus', update)
  return () => {
    window.removeEventListener(notificationPermissionChanged, update)
    window.removeEventListener('focus', update)
    stream?.close()
  }
}
