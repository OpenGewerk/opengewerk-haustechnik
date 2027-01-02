/**
 * What a screen is put up anew for (#781): another record in the address. The
 * router otherwise keeps the screen where only the id changes, with everything in
 * it, and a dialog opened for one record stood open for the next.
 */
export const anewForEachRecord = ({ params }: { readonly params: object }): object => params
