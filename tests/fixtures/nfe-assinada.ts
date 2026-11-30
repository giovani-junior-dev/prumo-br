// Assina o infNFe de uma NF-e de teste como o emissor faz (XML-DSig enveloped, C14N, RSA), com o
// certificado gerado no teste. A Signature fica depois do infNFe, dentro do NFe.
import { SignedXml } from "xml-crypto";
import type { CertificadoDeTeste } from "./certificado";

const ALGORITMOS = {
  sha1: { assinatura: "http://www.w3.org/2000/09/xmldsig#rsa-sha1", digest: "http://www.w3.org/2000/09/xmldsig#sha1" },
  sha256: { assinatura: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256", digest: "http://www.w3.org/2001/04/xmlenc#sha256" },
} as const;
const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const INF = "//*[local-name(.)='infNFe']";

/** M1: a SEFAZ assina o infProt do protocolo; a Signature fica dentro do protNFe, depois do infProt. */
export function assinarProtocolo(xml: string, cert: CertificadoDeTeste): string {
  const PROT = "//*[local-name(.)='infProt']";
  const sig = new SignedXml({
    privateKey: cert.privateKey,
    signatureAlgorithm: ALGORITMOS.sha1.assinatura,
    canonicalizationAlgorithm: C14N,
    getKeyInfoContent: () => `<X509Data><X509Certificate>${cert.certificadoBase64}</X509Certificate></X509Data>`,
  });
  sig.addReference({ xpath: PROT, transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature", C14N], digestAlgorithm: ALGORITMOS.sha1.digest });
  sig.computeSignature(xml, { location: { reference: PROT, action: "after" } });
  return sig.getSignedXml();
}

/** Perfil fora do padrão da NF-e, para os testes de recusa (S1). */
export interface PerfilDeAssinatura {
  assinatura?: string;
  digest?: string;
  canonicalizacao?: string;
  transforms?: string[];
}

export function assinarNFe(xml: string, cert: CertificadoDeTeste, algoritmo: keyof typeof ALGORITMOS = "sha1", perfil: PerfilDeAssinatura = {}): string {
  const sig = new SignedXml({
    privateKey: cert.privateKey,
    signatureAlgorithm: perfil.assinatura ?? ALGORITMOS[algoritmo].assinatura,
    canonicalizationAlgorithm: perfil.canonicalizacao ?? C14N,
    getKeyInfoContent: () => `<X509Data><X509Certificate>${cert.certificadoBase64}</X509Certificate></X509Data>`,
  });
  sig.addReference({ xpath: INF, transforms: perfil.transforms ?? ["http://www.w3.org/2000/09/xmldsig#enveloped-signature", C14N], digestAlgorithm: perfil.digest ?? ALGORITMOS[algoritmo].digest });
  sig.computeSignature(xml, { location: { reference: INF, action: "after" } });
  return sig.getSignedXml();
}
