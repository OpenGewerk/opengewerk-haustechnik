/**
 * What a screen is put up anew for (#781): another record in the address. The
 * router otherwise keeps the screen where only the id changes, with everything in
 * it, and a dialog opened for one record stood open for the next.
 */
export const anewForEachRecord = ({ params }: { readonly params: object }): object => params

/**
 * The same where a list stays beside the one chosen from it: the screen stays as
 * well, or the focus went from the link somebody is on to the top of the page.
 * What belongs to the one chosen has its id as its key there.
 *
 * @param of The params that make it another list, none where there is one only.
 */
export const anewForEachList =
  (...of: readonly string[]) =>
  ({ params }: { readonly params: object }): object =>
    Object.fromEntries(Object.entries(params).filter(([name]) => of.includes(name)))
