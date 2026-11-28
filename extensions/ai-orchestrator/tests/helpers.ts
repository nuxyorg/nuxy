/** Fake llama-server answers for the routing tests. */
export function toolAnswer(name: string, args: unknown) {
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: {
            content: '',
            tool_calls: [
              { id: 'c', type: 'function', function: { name, arguments: JSON.stringify(args) } },
            ],
          },
        },
      ],
    }),
    { status: 200 }
  )
}

export function textAnswer(content: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })
}
