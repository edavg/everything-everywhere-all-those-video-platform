/** Blanco y negro; el fucsia queda solo para las acciones de creación y envío. */
export const colors = {
  bg: '#FFFFFF',
  text: '#0A0A0A',
  muted: '#6B6B6B',
  line: '#ECECEC',
  surface: '#F6F6F6',
  fuchsia: '#FF2D95',
  fuchsiaDeep: '#C2006B',
  violet: '#A23CFF',
  danger: '#D92D20',
};

/** El gradiente "mágico" se repite cada 1/2 del largo para poder animarlo sin saltos. */
export const magicStops = [colors.fuchsiaDeep, colors.fuchsia, colors.violet, colors.fuchsiaDeep];

/** Nombres PostScript (iguales a los archivos en src/assets/fonts). */
export const fonts = {
  display: 'Montserrat-ExtraBold',
  title: 'Montserrat-Bold',
  label: 'Montserrat-SemiBold',
  body: 'Lato-Regular',
  bodyBold: 'Lato-Bold',
};
